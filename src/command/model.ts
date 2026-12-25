/*
 * Market Command Centre — pure model. No DOM, no network, no clock of its own.
 *
 * Inputs are the app's own data: live quotes, engine readings (state.mktScan),
 * timeframe analyses (buildAnalysis output), the economic calendar and the
 * page's connection facts. Every value derived here follows a rule written
 * next to it (and in docs/MARKET_COMMAND_CENTRE.md). A value that cannot be
 * computed from real data is null / UNKNOWN and is shown as such.
 */
import type {
  CalendarEntry, CalendarFacts, ChartBar, Direction, EngineTf, LiveQuote, MatrixCell, Reading, SentimentGroupId, TfAnalysis, Trend, VolClass, WatchInstrument
} from './types.ts';
import { CORE_TIMEFRAMES } from './types.ts';
import { currenciesOfDisplay, CURRENCY_COUNTRY, GROUP_LABELS } from './universe.ts';
import { dominantSession, eatClock, fxWeekOpen, type SessionState } from './sessions.ts';

/* ------------------------------------------------------------ helpers */

export const QUOTE_FRESH_MS = 60_000;
/** A reading older than this is not offered as an opportunity (same bound as the scanner score hand-off). */
export const OPPORTUNITY_MAX_AGE_MS = 15 * 60_000;
export const MIN_REWARD_RISK = 1;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pos = (v: unknown): number | null => (fin(v) && v > 0 ? v : null);

export function fmtPrice(v: number | null | undefined, digits: number): string {
  return fin(v) ? v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
}
export function fmtPct(v: number | null | undefined, digits = 2, signed = true): string {
  if (!fin(v)) return '—';
  return (signed && v > 0 ? '+' : '') + v.toFixed(digits) + '%';
}
export function ageText(ms: number | null): string {
  if (ms === null || !fin(ms) || ms < 0) return '—';
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  return h < 48 ? h + ' h ' + (m % 60) + ' min' : Math.floor(h / 24) + ' d';
}

/** True when the analysis can be used: it ran and returned values (a STALE analysis is the last closed data of a paused market). */
export function usable(a: TfAnalysis | null | undefined): a is TfAnalysis {
  return !!a && (a.status === 'AVAILABLE' || a.status === 'STALE');
}

/* ------------------------------------------------------------ trend & volatility */

/** Trend of one timeframe from the analyzer's classification (identifyTrend: price vs SMA20 and vs 20 closes ago). */
export function tfTrend(a: TfAnalysis | null | undefined): Trend {
  if (!usable(a)) return 'UNKNOWN';
  return a.trend === 'UPTREND' ? 'BULLISH' : a.trend === 'DOWNTREND' ? 'BEARISH' : a.trend === 'CONSOLIDATION' ? 'SIDEWAYS' : 'UNKNOWN';
}

/**
 * Market trend from D1, H4 and H1. Rule: with two or more timeframes read,
 * two agreeing (bullish or bearish) set the trend, otherwise SIDEWAYS. With
 * one timeframe read, that timeframe's trend (the detail says so).
 */
export function marketTrend(tfs: Partial<Record<EngineTf, TfAnalysis | null>>): { trend: Trend; detail: string; read: number } {
  const parts = CORE_TIMEFRAMES.map(tf => ({ tf, t: tfTrend(tfs[tf]) })).filter(p => p.t !== 'UNKNOWN');
  if (!parts.length) return { trend: 'UNKNOWN', detail: 'No timeframe analysis yet', read: 0 };
  const text = parts.map(p => p.tf + ' ' + p.t.toLowerCase()).join(' · ');
  if (parts.length === 1) return { trend: (parts[0] as { t: Trend }).t, detail: text + ' (1 of 3 timeframes read)', read: 1 };
  const up = parts.filter(p => p.t === 'BULLISH').length, down = parts.filter(p => p.t === 'BEARISH').length;
  const trend: Trend = up >= 2 ? 'BULLISH' : down >= 2 ? 'BEARISH' : 'SIDEWAYS';
  return { trend, detail: text, read: parts.length };
}

/** ATR-based volatility class: ATR(14) against the median true range of the last 50 closed candles (≥1.3× HIGH, ≤0.7× LOW). */
export function volClass(a: TfAnalysis | null | undefined): { cls: VolClass; ratio: number | null } {
  if (!usable(a) || !a.volatility) return { cls: 'UNKNOWN', ratio: null };
  const l = a.volatility.label;
  const ratio = fin(a.volatility.ratio) ? a.volatility.ratio : null;
  return { cls: l === 'ELEVATED' ? 'HIGH' : l === 'NORMAL' ? 'MODERATE' : l === 'SUBDUED' ? 'LOW' : 'UNKNOWN', ratio };
}

/* ------------------------------------------------------------ daily figures */

export interface DailyFigures { readonly change: number | null; readonly ref: number | null; readonly high: number | null; readonly low: number | null; readonly basis: string }

/**
 * Daily change, high and low from closed H1 candles and the live price.
 * Rule: the reference is the close of the last H1 candle that finished at or
 * before 00:00 UTC of the current trading day (Deriv's daily candle
 * boundary); high / low are the extremes of today's closed H1 candles and the
 * fresh live price. Without H1 candles nothing is computed.
 */
export function dailyFigures(h1: TfAnalysis | null | undefined, livePrice: number | null, liveAt: number, now: number): DailyFigures {
  const none: DailyFigures = { change: null, ref: null, high: null, low: null, basis: 'Needs closed H1 candles' };
  const bars = usable(h1) && Array.isArray(h1.chart) ? (h1.chart as readonly ChartBar[]) : [];
  if (bars.length < 2) return none;
  const last = bars[bars.length - 1] as ChartBar;
  const live = livePrice !== null && now - liveAt <= QUOTE_FRESH_MS ? livePrice : null;
  const anchor = live !== null ? liveAt : last.t + 3_600_000;
  const dayStart = Math.floor(anchor / 86_400_000) * 86_400_000;
  let ref: number | null = null;
  for (let i = bars.length - 1; i >= 0; i--) { const b = bars[i] as ChartBar; if (b.t + 3_600_000 <= dayStart) { ref = b.c; break; } }
  const today = bars.filter(b => b.t >= dayStart);
  const highs = today.map(b => b.h), lows = today.map(b => b.l);
  if (live !== null) { highs.push(live); lows.push(live); }
  const price = live ?? last.c;
  return {
    change: ref !== null && ref > 0 ? ((price - ref) / ref) * 100 : null, ref,
    high: highs.length ? Math.max(...highs) : null, low: lows.length ? Math.min(...lows) : null,
    basis: (live !== null ? 'Live price' : 'Last closed H1 close') + ' vs previous UTC daily close'
  };
}

/* ------------------------------------------------------------ watchlist rows */

export type RowSignal = 'BUY' | 'SELL' | 'WAIT' | 'STALE' | 'NO DATA' | 'SCANNING' | 'NO PROVIDER';

export interface SignalCellLike { readonly kind: string; readonly text: string; readonly title: string }

export type DataStatus = 'LIVE' | 'STALE' | 'UNAVAILABLE' | 'UNSUPPORTED' | 'PROVIDER_ERROR' | 'LOADING';

export interface WatchRow {
  readonly inst: WatchInstrument;
  readonly dataStatus: DataStatus;
  readonly dataDetail: string;
  readonly quote: LiveQuote;
  readonly quoteFresh: boolean;
  readonly spread: number | null;
  readonly daily: DailyFigures;
  readonly tfs: Partial<Record<EngineTf, TfAnalysis | null>>;
  readonly trend: Trend;
  readonly trendDetail: string;
  readonly rsi: number | null;
  readonly vol: VolClass;
  readonly volRatio: number | null;
  readonly reading: Reading | null;
  readonly signal: RowSignal;
  readonly signalDetail: string;
  readonly favourite: boolean;
  readonly loading: boolean;
}

/** Signal column: the engine's own state (the scanner's Signal cell), never recomputed here. */
export function rowSignal(inst: WatchInstrument, cell: SignalCellLike | null): { signal: RowSignal; detail: string } {
  if (!inst.symbol) return { signal: 'NO PROVIDER', detail: inst.unavailableReason };
  if (!cell) return { signal: 'SCANNING', detail: 'Waiting for the first engine scan.' };
  const k = cell.kind;
  const detail = cell.title || cell.text;
  if (k === 'buy') return { signal: 'BUY', detail };
  if (k === 'sell') return { signal: 'SELL', detail };
  if (k === 'wait' || k === 'lean-up' || k === 'lean-down') return { signal: 'WAIT', detail };
  if (k === 'stale') return { signal: 'STALE', detail: detail || 'Market closed or feed paused.' };
  if (k === 'scanning') return { signal: 'SCANNING', detail: 'First scan in progress.' };
  return { signal: 'NO DATA', detail: detail || 'No verified reading.' };
}

export interface RowInput {
  readonly inst: WatchInstrument;
  /** False when this surface has no candle provider for the market (e.g. an index CFD on the web). */
  readonly supported?: boolean;
  readonly quote: LiveQuote;
  readonly tfs: Partial<Record<EngineTf, TfAnalysis | null>>;
  readonly reading: Reading | null;
  readonly cell: SignalCellLike | null;
  readonly favourite: boolean;
  readonly loading: boolean;
  readonly now: number;
}

/**
 * Explicit per-instrument data status (§2 of the audit): every market states
 * whether its data is LIVE, STALE, UNAVAILABLE, UNSUPPORTED, PROVIDER_ERROR
 * or LOADING, derived only from observed facts (provider presence on this
 * surface, the core timeframe analyses, and the live tick). A failed provider
 * read (an UNAVAILABLE analysis) is PROVIDER_ERROR, never a silent blank.
 */
export function dataStatusOf(i: RowInput, quoteFresh: boolean): { status: DataStatus; detail: string } {
  if (!i.inst.symbol) return { status: 'UNSUPPORTED', detail: i.inst.unavailableReason };
  const core = CORE_TIMEFRAMES.map(tf => i.tfs[tf] ?? null);
  const usableCore = core.some(a => usable(a));
  const failed = core.find(a => !!a && a.status === 'UNAVAILABLE');
  const src = i.quote.sourceLabel || i.quote.source || '';
  const tickPart = i.quote.at > 0 ? 'tick ' + ageText(i.now - i.quote.at) + ' old' : 'no live tick';
  const h1Bars = usable(i.tfs.H1) && Array.isArray(i.tfs.H1.chart) ? i.tfs.H1.chart : [];
  const lastClose = h1Bars.length ? (h1Bars[h1Bars.length - 1] as ChartBar).t : null;
  const closePart = lastClose ? 'last H1 close ' + eatClock(lastClose, true) + ' EAT' : '';
  const withSrc = (base: string) => [src || null, base, closePart || null].filter(Boolean).join(' · ');
  if (usableCore) return quoteFresh
    ? { status: 'LIVE', detail: withSrc(tickPart) }
    : { status: 'STALE', detail: withSrc('no fresh tick') };
  if (failed) return { status: 'PROVIDER_ERROR', detail: String(failed.detail || 'Provider returned no verified candles').slice(0, 160) };
  if (i.supported === false) return { status: 'UNSUPPORTED', detail: 'No candle provider for this market on this surface.' };
  if (i.loading || quoteFresh) return { status: 'LOADING', detail: withSrc('reading provider candles') };
  return { status: 'UNAVAILABLE', detail: withSrc('no verified data yet') };
}

export function buildRow(i: RowInput): WatchRow {
  const quoteFresh = i.quote.price !== null && i.quote.at > 0 && i.now - i.quote.at <= QUOTE_FRESH_MS;
  const spread = i.quote.bid !== null && i.quote.ask !== null && i.quote.ask >= i.quote.bid ? i.quote.ask - i.quote.bid : null;
  const mt = marketTrend(i.tfs);
  const h1 = i.tfs.H1 ?? null;
  const volSrc = usable(h1) ? h1 : usable(i.tfs.H4) ? i.tfs.H4 : i.tfs.D1;
  const v = volClass(volSrc);
  const rsiSrc = usable(h1) ? h1 : null;
  const sig = rowSignal(i.inst, i.cell);
  const ds = dataStatusOf(i, quoteFresh);
  return {
    inst: i.inst, dataStatus: ds.status, dataDetail: ds.detail, quote: i.quote, quoteFresh, spread,
    daily: dailyFigures(h1, i.quote.price, i.quote.at, i.now),
    tfs: i.tfs, trend: mt.trend, trendDetail: mt.detail,
    rsi: rsiSrc && fin(rsiSrc.rsi) ? rsiSrc.rsi : null,
    vol: v.cls, volRatio: v.ratio,
    reading: i.reading, signal: sig.signal, signalDetail: sig.detail,
    favourite: i.favourite, loading: i.loading
  };
}

/* ------------------------------------------------------------ watchlist filters */

export type SortKey = 'default' | 'change' | 'volatility' | 'symbol';
export interface WatchFilters {
  readonly query: string;
  readonly category: 'ALL' | 'FAVOURITES' | WatchInstrument['category'];
  readonly trend: 'ALL' | Trend;
  readonly vol: 'ALL' | VolClass;
  readonly sort: SortKey;
  readonly dir: 'asc' | 'desc';
}
export const DEFAULT_WATCH_FILTERS: WatchFilters = { query: '', category: 'ALL', trend: 'ALL', vol: 'ALL', sort: 'default', dir: 'desc' };

const VOL_RANK: Readonly<Record<VolClass, number>> = { HIGH: 3, MODERATE: 2, LOW: 1, UNKNOWN: 0 };

export function filterRows(rows: readonly WatchRow[], f: WatchFilters): WatchRow[] {
  const q = f.query.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  let out = rows.filter(r => {
    if (q && !(r.inst.display.includes(q) || r.inst.name.toUpperCase().replace(/[^A-Z0-9]/g, '').includes(q))) return false;
    if (f.category === 'FAVOURITES' && !r.favourite) return false;
    if (f.category !== 'ALL' && f.category !== 'FAVOURITES' && r.inst.category !== f.category) return false;
    if (f.trend !== 'ALL' && r.trend !== f.trend) return false;
    if (f.vol !== 'ALL' && r.vol !== f.vol) return false;
    return true;
  });
  if (f.sort !== 'default') {
    const sign = f.dir === 'asc' ? 1 : -1;
    const key = (r: WatchRow): number | string | null =>
      f.sort === 'change' ? r.daily.change : f.sort === 'volatility' ? (r.volRatio ?? (VOL_RANK[r.vol] ? VOL_RANK[r.vol] / 10 : null)) : r.inst.display;
    out = out.slice().sort((a, b) => {
      const ka = key(a), kb = key(b);
      if (ka === null && kb === null) return 0;
      if (ka === null) return 1; /* unknown values always last */
      if (kb === null) return -1;
      if (typeof ka === 'string' && typeof kb === 'string') return sign * ka.localeCompare(kb);
      return sign * ((ka as number) - (kb as number));
    });
  }
  return out;
}

/* ------------------------------------------------------------ overview KPIs */

export interface Overview {
  readonly total: number;
  readonly withProvider: number;
  readonly liveQuotes: number;
  readonly publicFeeds: number;
  readonly trendKnown: number;
  readonly bullish: number;
  readonly bearish: number;
  readonly sideways: number;
  readonly highVol: number;
  readonly volKnown: number;
  readonly opportunities: number;
  readonly directional: number;
  readonly dataStatus: 'LIVE' | 'DEGRADED' | 'DOWN' | 'CHECKING';
  readonly latestTick: number;
}

export function overview(rows: readonly WatchRow[], opportunities: number, directional: number, feedState: string): Overview {
  const withProvider = rows.filter(r => r.inst.symbol).length;
  const publicFeeds = rows.filter(r => r.inst.publicFeed).length;
  const liveQuotes = rows.filter(r => r.quoteFresh).length;
  const known = rows.filter(r => r.trend !== 'UNKNOWN');
  const volKnown = rows.filter(r => r.vol !== 'UNKNOWN').length;
  const latestTick = rows.reduce((m, r) => Math.max(m, r.quote.at || 0), 0);
  /* LIVE: the stream is up and at least half of the public feeds ticked in the last minute. */
  const dataStatus = feedState === 'CHECKING' ? 'CHECKING'
    : feedState === 'CONNECTED' && liveQuotes >= Math.ceil(publicFeeds / 2) ? 'LIVE'
    : liveQuotes > 0 || feedState === 'DEGRADED' || feedState === 'CONNECTED' ? 'DEGRADED' : 'DOWN';
  return {
    total: rows.length, withProvider, liveQuotes, publicFeeds,
    trendKnown: known.length, bullish: known.filter(r => r.trend === 'BULLISH').length, bearish: known.filter(r => r.trend === 'BEARISH').length,
    sideways: known.filter(r => r.trend === 'SIDEWAYS').length,
    highVol: rows.filter(r => r.vol === 'HIGH').length, volKnown, opportunities, directional, dataStatus, latestTick
  };
}

/* ------------------------------------------------------------ opportunities */

export interface Opportunity {
  readonly symbol: string;
  readonly display: string;
  readonly digits: number;
  readonly side: 'BUY' | 'SELL';
  readonly price: number | null;
  readonly entry: number;
  readonly entryLow: number;
  readonly entryHigh: number;
  readonly stopLoss: number;
  readonly tp1: number;
  readonly tp2: number | null;
  readonly tp3: number | null;
  readonly confidence: number | null;
  readonly setupScore: number | null;
  readonly rr: number;
  readonly timeframe: string;
  readonly generatedAt: number | null;
  readonly ageMs: number | null;
  readonly expiresAt: number | null;
  readonly justification: string;
  readonly source: string;
}

export interface OpportunityInput {
  readonly row: WatchRow;
  readonly expiresAt: number | null;
  readonly setupScore: number | null;
  readonly newsAside: boolean;
}

export interface OpportunityResult { readonly list: Opportunity[]; readonly directional: number; readonly excluded: { readonly symbol: string; readonly reason: string }[] }

/**
 * Validated opportunities. A BUY / SELL reading of the engine is listed only
 * when every check passes:
 *   1. the reading is current (the scanner's Signal cell is BUY / SELL, not STALE) and not daily-context-only;
 *   2. entry, stop loss and target 1 exist and sit on the correct sides (BUY: SL < entry < TP1, TP2 beyond TP1);
 *   3. reward-to-risk to target 1 is at least 1.0;
 *   4. the reading is at most 15 minutes old and its lease has not expired;
 *   5. no high-impact release stand-aside window is active for the market.
 * One entry per market (the engine keeps one reading per market). Sorted by confidence.
 */
export function opportunities(inputs: readonly OpportunityInput[], now: number): OpportunityResult {
  const list: Opportunity[] = [];
  const excluded: { symbol: string; reason: string }[] = [];
  let directional = 0;
  for (const { row, expiresAt, setupScore, newsAside } of inputs) {
    const r = row.reading;
    if (!r || !row.inst.symbol || (r.side !== 'BUY' && r.side !== 'SELL')) continue;
    directional++;
    const reject = (reason: string) => { excluded.push({ symbol: row.inst.display, reason }); };
    if (!r.ok) { reject('engine reported an error'); continue; }
    if (row.signal !== 'BUY' && row.signal !== 'SELL') { reject('reading is ' + row.signal.toLowerCase()); continue; }
    if (r.dailyOnly) { reject('daily context only'); continue; }
    const e = pos(r.entry), sl = pos(r.stopLoss), t1 = pos(r.tp1), t2 = pos(r.tp2), t3 = pos(r.tp3);
    if (e === null || sl === null || t1 === null) { reject('incomplete levels'); continue; }
    const buy = r.side === 'BUY';
    const geometry = buy ? sl < e && e < t1 && (t2 === null || t2 > t1) && (t3 === null || t2 === null || t3 > t2)
      : sl > e && e > t1 && (t2 === null || t2 < t1) && (t3 === null || t2 === null || t3 < t2);
    if (!geometry) { reject('levels on the wrong side of entry'); continue; }
    const rr = Math.abs(t1 - e) / Math.abs(e - sl);
    if (!(rr >= MIN_REWARD_RISK)) { reject('reward-to-risk ' + rr.toFixed(2) + ' below ' + MIN_REWARD_RISK.toFixed(1)); continue; }
    const at = r.generatedAt ?? r.candleAt;
    if (at === null) { reject('no generation timestamp'); continue; }
    if (at > now) { reject('reading timestamped in the future'); continue; }
    if (now - at > OPPORTUNITY_MAX_AGE_MS) { reject('reading older than 15 minutes'); continue; }
    if (expiresAt !== null && expiresAt <= now) { reject('signal lease expired'); continue; }
    if (newsAside) { reject('inside a high-impact news window'); continue; }
    /* Entry zone: the engine's entry ± 10% of the stop distance (a reference band, not an order). */
    const band = Math.abs(e - sl) * 0.1;
    const h1 = row.tfs.H1 ?? null;
    const ctx: string[] = [];
    if (usable(h1)) {
      if (fin(h1.rsi)) ctx.push('H1 RSI ' + h1.rsi.toFixed(0));
      if (fin(h1.ema20) && fin(h1.ema50)) ctx.push('EMA20 ' + (h1.ema20 > h1.ema50 ? 'above' : 'below') + ' EMA50');
      if (h1.macd && fin(h1.macd.histogram)) ctx.push('MACD histogram ' + (h1.macd.histogram >= 0 ? 'positive' : 'negative'));
    }
    if (row.trend !== 'UNKNOWN') ctx.push('D1/H4/H1 trend ' + row.trend.toLowerCase());
    list.push({
      symbol: row.inst.symbol, display: row.inst.display, digits: row.inst.digits, side: r.side,
      price: row.quoteFresh ? row.quote.price : null,
      entry: e, entryLow: e - band, entryHigh: e + band, stopLoss: sl, tp1: t1, tp2: t2, tp3: t3,
      confidence: r.confidence, setupScore, rr,
      timeframe: r.engineTf || 'MTF', generatedAt: at, ageMs: now - at, expiresAt,
      justification: ('Engine multi-timeframe vote: ' + (r.votes || r.mtfSignal || 'not reported') + '.') + (ctx.length ? ' ' + ctx.join(' · ') + '.' : ''),
      source: r.source || 'unavailable'
    });
  }
  list.sort((a, b) => (b.confidence ?? -1) - (a.confidence ?? -1) || b.rr - a.rr);
  return { list, directional, excluded };
}

/* ------------------------------------------------------------ multi-timeframe matrix */

/**
 * Matrix cell of one timeframe. Rule: the analyzer's trend (UPTREND /
 * DOWNTREND / CONSOLIDATION) and its signal vote (BUY / SELL / WAIT):
 * uptrend not voting SELL = BULLISH; downtrend not voting BUY = BEARISH;
 * trend and vote opposed = CONFLICT; consolidation = NEUTRAL.
 */
export function matrixCell(a: TfAnalysis | null | undefined, loading = false): MatrixCell {
  if (!a) return loading ? 'LOADING' : 'UNAVAILABLE';
  if (!usable(a)) return 'UNAVAILABLE';
  const d: Direction | undefined = a.direction;
  if (a.trend === 'UPTREND') return d === 'BEARISH' ? 'CONFLICT' : 'BULLISH';
  if (a.trend === 'DOWNTREND') return d === 'BULLISH' ? 'CONFLICT' : 'BEARISH';
  return 'NEUTRAL';
}

/** Row alignment: how many read timeframes agree with the majority direction. */
export function alignment(cells: readonly MatrixCell[]): { label: string; agree: number; read: number; dir: 'BULLISH' | 'BEARISH' | 'MIXED' | 'NONE' } {
  const read = cells.filter(c => c === 'BULLISH' || c === 'BEARISH' || c === 'NEUTRAL' || c === 'CONFLICT');
  const up = read.filter(c => c === 'BULLISH').length, down = read.filter(c => c === 'BEARISH').length;
  if (!read.length) return { label: 'No data', agree: 0, read: 0, dir: 'NONE' };
  const dir = up > down ? 'BULLISH' : down > up ? 'BEARISH' : 'MIXED';
  const agree = Math.max(up, down);
  return { label: dir === 'MIXED' ? 'Mixed ' + up + '↑ ' + down + '↓' : agree + '/' + read.length + ' ' + (dir === 'BULLISH' ? 'bullish' : 'bearish'), agree, read: read.length, dir };
}

/* ------------------------------------------------------------ sentiment */

export interface Sentiment {
  readonly id: SentimentGroupId;
  readonly label: string;
  readonly members: readonly string[];
  readonly cells: number;
  readonly expected: number;
  readonly bullishPct: number | null;
  readonly bearishPct: number | null;
  readonly neutralPct: number | null;
  /** Mean |engine bias score| / 5 × 100 over the read cells. */
  readonly strength: number | null;
  readonly momentum: string;
  /** % of members whose read D1/H4/H1 cells (at least two) all point the same way. */
  readonly alignedPct: number | null;
  readonly dominant: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNKNOWN';
}

/**
 * Technical sentiment of a group: calculated by this app from its own candle
 * analysis (D1, H4, H1 matrix cells of every member). It is NOT positioning,
 * order-flow or COT data, and no external positioning source is connected.
 */
export function sentiment(id: SentimentGroupId, rows: readonly WatchRow[]): Sentiment {
  const members = rows.filter(r => r.inst.group === id && r.inst.symbol);
  const cells: MatrixCell[] = [];
  const scores: number[] = [];
  let aligned = 0, alignable = 0, momUp = 0, momDown = 0, momRead = 0;
  for (const r of members) {
    const mine: MatrixCell[] = [];
    for (const tf of CORE_TIMEFRAMES) {
      const a = r.tfs[tf];
      const c = matrixCell(a);
      if (c === 'UNAVAILABLE' || c === 'LOADING') continue;
      mine.push(c); cells.push(c);
      if (usable(a) && fin(a.biasScore)) scores.push(Math.abs(a.biasScore));
    }
    if (mine.length >= 2) { alignable++; if (mine.every(c => c === 'BULLISH') || mine.every(c => c === 'BEARISH')) aligned++; }
    const h1 = r.tfs.H1;
    if (usable(h1) && fin(h1.rsi) && h1.macd && fin(h1.macd.histogram)) {
      momRead++;
      if (h1.rsi > 55 && h1.macd.histogram > 0) momUp++;
      else if (h1.rsi < 45 && h1.macd.histogram < 0) momDown++;
    }
  }
  const n = cells.length;
  const pct = (k: number) => (n ? Math.round((k / n) * 100) : null);
  const bull = cells.filter(c => c === 'BULLISH').length, bear = cells.filter(c => c === 'BEARISH').length;
  const bullishPct = pct(bull), bearishPct = pct(bear);
  const neutralPct = n ? 100 - (bullishPct ?? 0) - (bearishPct ?? 0) : null;
  const momentum = !momRead ? 'Not read' : momUp > momDown ? 'Positive (' + momUp + ' of ' + momRead + ' H1)' : momDown > momUp ? 'Negative (' + momDown + ' of ' + momRead + ' H1)' : 'Flat (' + momRead + ' H1 read)';
  const dominant = !n ? 'UNKNOWN' : bull > bear && bull > n - bull - bear ? 'BULLISH' : bear > bull && bear > n - bull - bear ? 'BEARISH' : 'NEUTRAL';
  return {
    id, label: GROUP_LABELS[id], members: members.map(m => m.inst.display), cells: n, expected: members.length * CORE_TIMEFRAMES.length,
    bullishPct, bearishPct, neutralPct,
    strength: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length / 5) * 100) : null,
    momentum, alignedPct: alignable ? Math.round((aligned / alignable) * 100) : null, dominant
  };
}

/* ------------------------------------------------------------ calendar */

export interface CalendarRow {
  readonly key: string;
  readonly event: string;
  readonly currency: string;
  readonly country: string;
  readonly t: number | null;
  readonly impact: 'High' | 'Medium' | 'Low' | 'Holiday';
  readonly previous: string;
  readonly forecast: string;
  readonly actual: string;
  readonly related: readonly string[];
  readonly phase: 'past' | 'aside' | 'soon' | 'later' | 'allday';
}

export const STAND_ASIDE_MIN = 30;

/** Calendar rows from `from` to `to` (ms), in time order. Related markets: watchlist markets priced in the event currency. */
export function calendarRows(entries: readonly CalendarEntry[] | null, watch: readonly WatchInstrument[], now: number, from: number, to: number): CalendarRow[] | null {
  if (!entries) return null;
  const out: CalendarRow[] = [];
  entries.forEach((e, idx) => {
    if (!e || typeof e.event !== 'string') return;
    const t = fin(e.t) ? e.t : null;
    if (t !== null && (t < from || t > to)) return;
    if (t === null) return; /* all-day entries (holidays) are listed on the News page */
    const ccy = String(e.country || '').toUpperCase().slice(0, 4);
    const impact = e.impact === 'High' || e.impact === 'Medium' || e.impact === 'Holiday' ? e.impact : 'Low';
    const related = watch.filter(w => w.symbol && currenciesOfDisplay(w).includes(ccy)).map(w => w.display);
    const phase: CalendarRow['phase'] = t + STAND_ASIDE_MIN * 60_000 < now ? 'past'
      : impact === 'High' && t - STAND_ASIDE_MIN * 60_000 <= now ? 'aside'
      : t - now <= 3 * 3_600_000 ? 'soon' : 'later';
    out.push({
      key: idx + '|' + t + '|' + e.event, event: e.event.slice(0, 120), currency: ccy, country: CURRENCY_COUNTRY[ccy] ?? ccy, t, impact,
      previous: String(e.previous ?? ''), forecast: String(e.forecast ?? ''), actual: String(e.actual ?? ''), related, phase
    });
  });
  return out.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

/** High-impact proximity across the watchlist: inside a stand-aside window now, or within three hours. */
export function eventProximity(cal: CalendarFacts, now: number): { state: 'aside' | 'soon' | 'clear' | 'unknown'; next: CalendarEntry | null; minutes: number | null } {
  if (!cal.entries) return { state: 'unknown', next: null, minutes: null };
  const high = cal.entries.filter(e => e && e.impact === 'High' && fin(e.t) && (e.t as number) + STAND_ASIDE_MIN * 60_000 > now).sort((a, b) => (a.t as number) - (b.t as number));
  const next = high[0] ?? null;
  if (!next) return { state: 'clear', next: null, minutes: null };
  const t = next.t as number;
  const minutes = Math.round((t - now) / 60_000);
  if (t - STAND_ASIDE_MIN * 60_000 <= now) return { state: 'aside', next, minutes };
  if (t - now <= 3 * 3_600_000) return { state: 'soon', next, minutes };
  return { state: 'clear', next, minutes };
}

/* ------------------------------------------------------------ risk monitor */

export type RiskClass = 'LOW RISK' | 'MODERATE RISK' | 'HIGH RISK' | 'EXTREME CONDITIONS' | 'INSUFFICIENT DATA';

export interface RiskFactor { readonly id: string; readonly label: string; readonly value: string; readonly points: number; readonly rule: string }
export interface RiskAssessment {
  readonly cls: RiskClass;
  readonly points: number;
  readonly factors: readonly RiskFactor[];
  readonly avgSpreadPctAtr: number | null;
  readonly avgAtrPct: number | null;
  readonly unusual: readonly string[];
  readonly conflicts: readonly string[];
  readonly coverage: number | null;
}

export const RISK_RULES = Object.freeze({
  bands: 'LOW 0–1 points · MODERATE 2–3 · HIGH 4–5 · EXTREME 6 or more. Fewer than 3 markets with an H1 analysis = INSUFFICIENT DATA.',
  event: 'High-impact release: inside a stand-aside window (30 min before to 30 min after) +3; within 3 hours +1.',
  volatility: 'ATR(14) ≥ 1.3× median true range (H1) on ≥ 50% of read markets +2; on ≥ 25% +1.',
  unusual: 'Live price more than 2× H1 ATR from the last H1 close, or last H1 range above 3× ATR: 1–2 markets +1; 3 or more +2.',
  spread: 'Average spread above 25% of H1 ATR (only where the feed supplies bid and ask) +1.',
  conflicts: 'D1 and H1 cells opposed (bullish vs bearish) on ≥ 40% of markets with both read +1.',
  quality: 'Markets with a provider whose H1 analysis is current: below 50% +2; below 80% +1.',
  liquidity: 'Outside every main session or during the FX weekend +1 (thin liquidity).'
});

/** "45 min" / "2 h 05 min" for the briefing. */
function countdownText(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min';
}

export function riskAssessment(rows: readonly WatchRow[], cal: CalendarFacts, sessions: readonly SessionState[], now: number): RiskAssessment {
  const factors: RiskFactor[] = [];
  const provided = rows.filter(r => r.inst.symbol);
  const h1Read = provided.filter(r => usable(r.tfs.H1));
  const h1Current = provided.filter(r => r.tfs.H1?.status === 'AVAILABLE');
  const coverage = provided.length ? h1Current.length / provided.length : null;

  /* 1. event proximity */
  const ev = eventProximity(cal, now);
  const evPts = ev.state === 'aside' ? 3 : ev.state === 'soon' ? 1 : 0;
  factors.push({ id: 'event', label: 'Major event proximity', points: evPts, rule: RISK_RULES.event,
    value: ev.state === 'unknown' ? 'Calendar not loaded — proximity unknown' : ev.next ? ev.next.country + ' ' + ev.next.event + ' ' + (ev.minutes !== null && ev.minutes >= 0 ? 'in ' + ev.minutes + ' min' : (ev.minutes !== null ? Math.abs(ev.minutes) + ' min ago' : '')) : 'No high-impact release ahead this week' });

  /* 2. volatility */
  const volRead = provided.filter(r => r.vol !== 'UNKNOWN');
  const high = volRead.filter(r => r.vol === 'HIGH').length;
  const share = volRead.length ? high / volRead.length : 0;
  const volPts = !volRead.length ? 0 : share >= 0.5 ? 2 : share >= 0.25 ? 1 : 0;
  factors.push({ id: 'volatility', label: 'Volatility level', points: volPts, rule: RISK_RULES.volatility,
    value: volRead.length ? high + ' of ' + volRead.length + ' markets elevated (' + Math.round(share * 100) + '%)' : 'Not read yet' });

  /* ATR % of price (display) */
  const atrPcts = h1Read.map(r => { const a = r.tfs.H1 as TfAnalysis; return fin(a.atr) && fin(a.price) && a.price > 0 ? (a.atr / a.price) * 100 : null; }).filter(fin);
  const avgAtrPct = atrPcts.length ? atrPcts.reduce((a, b) => a + b, 0) / atrPcts.length : null;

  /* 3. unusual movement */
  const unusual: string[] = [];
  for (const r of h1Read) {
    const a = r.tfs.H1 as TfAnalysis;
    const bars = (a.chart ?? []) as readonly ChartBar[];
    const last = bars[bars.length - 1];
    if (!fin(a.atr) || a.atr <= 0 || !last) continue;
    const gap = r.quoteFresh && r.quote.price !== null ? Math.abs(r.quote.price - last.c) / a.atr : 0;
    const range = (last.h - last.l) / a.atr;
    if (gap > 2 || range > 3) unusual.push(r.inst.display + (gap > 2 ? ' (' + gap.toFixed(1) + '× ATR from last close)' : ' (last H1 range ' + range.toFixed(1) + '× ATR)'));
  }
  const unPts = unusual.length >= 3 ? 2 : unusual.length ? 1 : 0;
  factors.push({ id: 'unusual', label: 'Unusual price movement', points: unPts, rule: RISK_RULES.unusual, value: unusual.length ? unusual.slice(0, 4).join(', ') : 'None detected' });

  /* 4. spread */
  const sp = h1Read.map(r => { const a = r.tfs.H1 as TfAnalysis; return r.spread !== null && fin(a.atr) && a.atr > 0 ? (r.spread / a.atr) * 100 : null; }).filter(fin);
  const avgSpreadPctAtr = sp.length ? sp.reduce((a, b) => a + b, 0) / sp.length : null;
  const spPts = avgSpreadPctAtr !== null && avgSpreadPctAtr > 25 ? 1 : 0;
  factors.push({ id: 'spread', label: 'Average spread', points: spPts, rule: RISK_RULES.spread,
    value: avgSpreadPctAtr === null ? 'Not supplied by the feed (bid/ask unavailable)' : avgSpreadPctAtr.toFixed(1) + '% of H1 ATR over ' + sp.length + ' markets' });

  /* 5. signal conflicts */
  const both = provided.filter(r => { const d = matrixCell(r.tfs.D1), h = matrixCell(r.tfs.H1); return (d === 'BULLISH' || d === 'BEARISH') && (h === 'BULLISH' || h === 'BEARISH'); });
  const conflicts = both.filter(r => matrixCell(r.tfs.D1) !== matrixCell(r.tfs.H1)).map(r => r.inst.display);
  const cShare = both.length ? conflicts.length / both.length : 0;
  const cPts = both.length && cShare >= 0.4 ? 1 : 0;
  factors.push({ id: 'conflicts', label: 'Signal conflicts', points: cPts, rule: RISK_RULES.conflicts,
    value: both.length ? conflicts.length + ' of ' + both.length + ' markets D1 vs H1 opposed' + (conflicts.length ? ' (' + conflicts.slice(0, 4).join(', ') + ')' : '') : 'Not enough D1/H1 readings' });

  /* 6. data quality */
  const qPts = coverage === null ? 0 : coverage < 0.5 ? 2 : coverage < 0.8 ? 1 : 0;
  factors.push({ id: 'quality', label: 'Market data quality', points: qPts, rule: RISK_RULES.quality,
    value: coverage === null ? 'No market with a provider' : h1Current.length + ' of ' + provided.length + ' markets with a current H1 analysis (' + Math.round(coverage * 100) + '%)' });

  /* 7. liquidity */
  const anyOpen = sessions.some(s => s.status === 'OPEN');
  const weekend = !fxWeekOpen(now);
  const lPts = weekend || !anyOpen ? 1 : 0;
  factors.push({ id: 'liquidity', label: 'Liquidity', points: lPts, rule: RISK_RULES.liquidity,
    value: weekend ? (sessions.some(s => s.status === 'HOLIDAY') ? 'Market holiday' : 'FX weekend') + ' — forex, metals and indices closed; crypto only' : anyOpen ? 'Main session open: ' + dominantSession(sessions) : 'Between main sessions — thin liquidity' });

  const points = factors.reduce((a, f) => a + f.points, 0);
  const cls: RiskClass = h1Read.length < 3 ? 'INSUFFICIENT DATA' : points >= 6 ? 'EXTREME CONDITIONS' : points >= 4 ? 'HIGH RISK' : points >= 2 ? 'MODERATE RISK' : 'LOW RISK';
  return { cls, points, factors, avgSpreadPctAtr, avgAtrPct, unusual, conflicts, coverage };
}

/* ------------------------------------------------------------ briefing */

export interface BriefLine { readonly text: string; readonly symbol?: string }
export interface Briefing {
  readonly at: number;
  readonly basis: string;
  readonly overallTrend: 'Bullish' | 'Bearish' | 'Mixed' | 'Insufficient data';
  readonly strength: number | null;
  readonly volatility: 'Low' | 'Moderate' | 'High' | 'Unknown';
  readonly session: string;
  readonly keyObservation: string;
  readonly strongestBullish: readonly BriefLine[];
  readonly strongestBearish: readonly BriefLine[];
  readonly levels: readonly BriefLine[];
  readonly momentum: string;
  readonly breakouts: readonly BriefLine[];
  readonly reversals: readonly BriefLine[];
  readonly conflicts: readonly BriefLine[];
  readonly events: readonly BriefLine[];
  readonly opportunities: readonly BriefLine[];
  readonly riskWarning: readonly string[];
}

const biasSum = (r: WatchRow): number => CORE_TIMEFRAMES.reduce((s, tf) => { const a = r.tfs[tf]; return s + (usable(a) && fin(a.biasScore) ? a.biasScore : 0); }, 0);
const biasText = (r: WatchRow): string => CORE_TIMEFRAMES.map(tf => { const a = r.tfs[tf]; return tf + ' ' + (usable(a) && fin(a.biasScore) ? (a.biasScore > 0 ? '+' : '') + a.biasScore : '—'); }).join(' / ');

/**
 * The market briefing. Deterministic: every sentence is produced by a rule
 * over the readings above (no language model is involved).
 */
export function briefing(rows: readonly WatchRow[], opps: OpportunityResult, risk: RiskAssessment, cal: CalendarFacts, sessions: readonly SessionState[], now: number): Briefing {
  const provided = rows.filter(r => r.inst.symbol);
  const known = provided.filter(r => r.trend !== 'UNKNOWN');
  const bull = known.filter(r => r.trend === 'BULLISH'), bear = known.filter(r => r.trend === 'BEARISH');
  /* Overall: one side leads when it has ≥ 3 markets and at least 1.5× the other side. */
  const overallTrend: Briefing['overallTrend'] = known.length < 3 ? 'Insufficient data'
    : bull.length >= 3 && bull.length >= 1.5 * Math.max(bear.length, 1) ? 'Bullish'
    : bear.length >= 3 && bear.length >= 1.5 * Math.max(bull.length, 1) ? 'Bearish' : 'Mixed';
  const scores: number[] = [];
  for (const r of provided) for (const tf of CORE_TIMEFRAMES) { const a = r.tfs[tf]; if (usable(a) && fin(a.biasScore)) scores.push(Math.abs(a.biasScore)); }
  const strength = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length / 5) * 100) : null;
  const volRead = provided.filter(r => r.vol !== 'UNKNOWN');
  const highShare = volRead.length ? volRead.filter(r => r.vol === 'HIGH').length / volRead.length : 0;
  const lowShare = volRead.length ? volRead.filter(r => r.vol === 'LOW').length / volRead.length : 0;
  const volatility: Briefing['volatility'] = !volRead.length ? 'Unknown' : highShare >= 0.4 ? 'High' : lowShare >= 0.5 ? 'Low' : 'Moderate';
  const line = (r: WatchRow): BriefLine => ({ symbol: r.inst.symbol ?? '', text: r.inst.display + ' — bias ' + biasText(r) + (r.rsi !== null ? ', H1 RSI ' + r.rsi.toFixed(0) : '') });
  const strongestBullish = bull.slice().sort((a, b) => biasSum(b) - biasSum(a)).slice(0, 3).map(line);
  const strongestBearish = bear.slice().sort((a, b) => biasSum(a) - biasSum(b)).slice(0, 3).map(line);

  /* Levels: nearest H4 (else H1) support and resistance of the strongest directional markets, distance in ATR. */
  const levels: BriefLine[] = [];
  for (const r of [...bull, ...bear].sort((a, b) => Math.abs(biasSum(b)) - Math.abs(biasSum(a))).slice(0, 4)) {
    const a = usable(r.tfs.H4) ? r.tfs.H4 : usable(r.tfs.H1) ? r.tfs.H1 : null;
    if (!a || !fin(a.price)) continue;
    const s = a.support?.[0], res = a.resistance?.[0];
    const d = (v: number | undefined) => (fin(v) && fin(a.atr) && a.atr > 0 ? ' (' + (Math.abs(v - (a.price as number)) / a.atr).toFixed(1) + '× ATR)' : '');
    levels.push({ symbol: r.inst.symbol ?? '', text: r.inst.display + ' ' + a.timeframe + ': support ' + (fin(s) ? fmtPrice(s, r.inst.digits) + d(s) : '—') + ' · resistance ' + (fin(res) ? fmtPrice(res, r.inst.digits) + d(res) : '—') });
  }

  /* Momentum: H1 RSI zones and MACD histogram signs. */
  const h1 = provided.map(r => r.tfs.H1).filter(usable);
  const ob = provided.filter(r => r.rsi !== null && r.rsi >= 70).map(r => r.inst.display);
  const os = provided.filter(r => r.rsi !== null && r.rsi <= 30).map(r => r.inst.display);
  const macdUp = h1.filter(a => a.macd && fin(a.macd.histogram) && a.macd.histogram > 0).length;
  const momentum = !h1.length ? 'Not read yet.' : macdUp + ' of ' + h1.length + ' markets with a positive H1 MACD histogram.'
    + (ob.length ? ' Overbought (RSI ≥ 70): ' + ob.join(', ') + '.' : '') + (os.length ? ' Oversold (RSI ≤ 30): ' + os.join(', ') + '.' : '') + (!ob.length && !os.length ? ' No market at an RSI extreme.' : '');

  /* Breakouts: price within 0.3× ATR of the nearest H1 level in the trend's direction; or Bollinger bandwidth at its lowest decile (compression). */
  const breakouts: BriefLine[] = [];
  const reversals: BriefLine[] = [];
  for (const r of provided) {
    const a = r.tfs.H1;
    if (!usable(a) || !fin(a.price) || !fin(a.atr) || a.atr <= 0) continue;
    const res = a.resistance?.[0], sup = a.support?.[0];
    if (r.trend === 'BULLISH' && fin(res) && (res - a.price) / a.atr <= 0.3) breakouts.push({ symbol: r.inst.symbol ?? '', text: r.inst.display + ' testing H1 resistance ' + fmtPrice(res, r.inst.digits) + ' in an uptrend' });
    else if (r.trend === 'BEARISH' && fin(sup) && (a.price - sup) / a.atr <= 0.3) breakouts.push({ symbol: r.inst.symbol ?? '', text: r.inst.display + ' testing H1 support ' + fmtPrice(sup, r.inst.digits) + ' in a downtrend' });
    else {
      const bars = (a.chart ?? []) as readonly ChartBar[];
      const widths = bars.map(b => (fin(b.bbUpper) && fin(b.bbLower) && fin(b.bbMid) && b.bbMid > 0 ? (b.bbUpper - b.bbLower) / b.bbMid : null)).filter(fin);
      const lastW = widths[widths.length - 1];
      if (widths.length >= 40 && fin(lastW)) {
        const sorted = widths.slice().sort((x, y) => x - y);
        const decile = sorted[Math.floor(sorted.length * 0.1)] as number;
        if (lastW <= decile) breakouts.push({ symbol: r.inst.symbol ?? '', text: r.inst.display + ' H1 Bollinger bandwidth at its narrowest decile — compression, direction not known' });
      }
    }
    const d1 = tfTrend(r.tfs.D1);
    if (fin(a.rsi) && a.rsi >= 70) reversals.push({ symbol: r.inst.symbol ?? '', text: r.inst.display + ' H1 RSI ' + a.rsi.toFixed(0) + ' (overbought)' + (d1 === 'BEARISH' ? ' against a bearish D1 trend' : '') });
    else if (fin(a.rsi) && a.rsi <= 30) reversals.push({ symbol: r.inst.symbol ?? '', text: r.inst.display + ' H1 RSI ' + a.rsi.toFixed(0) + ' (oversold)' + (d1 === 'BULLISH' ? ' against a bullish D1 trend' : '') });
  }
  const conflicts = risk.conflicts.map(s => ({ text: s + ' — D1 and H1 point opposite ways' }));

  /* Events: the next high-impact releases within 24 hours. */
  const events: BriefLine[] = (cal.entries ?? [])
    .filter(e => e && e.impact === 'High' && fin(e.t) && (e.t as number) > now - STAND_ASIDE_MIN * 60_000 && (e.t as number) <= now + 86_400_000)
    .sort((a, b) => (a.t as number) - (b.t as number)).slice(0, 4)
    .map(e => ({ text: e.country + ' ' + e.event + ' · ' + eatClock(e.t as number) + ' EAT' + ((e.t as number) <= now ? ' (released)' : ' (in ' + countdownText((e.t as number) - now) + ')') }));

  const oppLines = opps.list.slice(0, 3).map(o => ({ symbol: o.symbol, text: o.display + ' ' + o.side + ' · confidence ' + (o.confidence ?? '—') + '% · R:R ' + o.rr.toFixed(2) + ' — ' + o.justification }));

  const ev = eventProximity(cal, now);
  const keyObservation = ev.state === 'aside' && ev.next ? 'A high-impact release is inside its stand-aside window: ' + ev.next.country + ' ' + ev.next.event + '. Expect abnormal ranges; no new setups are qualified in affected markets.'
    : strongestBullish[0] && (!strongestBearish[0] || Math.abs(biasSum(bull[0] as WatchRow)) >= Math.abs(biasSum(bear[0] as WatchRow))) && bull.length ? 'Strongest aligned market: ' + (strongestBullish[0] as BriefLine).text + ' (bullish on D1/H4/H1 majority).'
    : strongestBearish[0] ? 'Strongest aligned market: ' + strongestBearish[0].text + ' (bearish on D1/H4/H1 majority).'
    : known.length ? 'No market shows a two-timeframe trend agreement right now.' : 'Waiting for timeframe analyses.';

  const riskWarning: string[] = [risk.cls + ' (' + risk.points + ' points).'];
  for (const f of risk.factors) if (f.points > 0) riskWarning.push(f.label + ': ' + f.value + '.');
  const top = opps.list[0];
  if (top) riskWarning.push(top.display + ' ' + top.side + ' is invalidated if price trades through ' + fmtPrice(top.stopLoss, top.digits) + '.');
  if (risk.cls === 'INSUFFICIENT DATA') riskWarning.push('Fewer than three markets have an H1 analysis; conclusions are withheld.');

  return {
    at: now, basis: provided.length + ' markets · ' + scores.length + ' timeframe readings · ' + h1.length + ' H1 analyses',
    overallTrend, strength, volatility, session: dominantSession(sessions), keyObservation,
    strongestBullish, strongestBearish, levels, momentum, breakouts: breakouts.slice(0, 5), reversals: reversals.slice(0, 5),
    conflicts: conflicts.slice(0, 5), events, opportunities: oppLines, riskWarning
  };
}

/* ------------------------------------------------------------ session volatility */

/**
 * Session volatility: mean H1 candle range divided by ATR(14), over the
 * candles that opened inside the session's hours in the last five days,
 * across the session's markets. ≥ 1.2 HIGH, ≤ 0.8 LOW.
 */
export function sessionVolatility(rows: readonly WatchRow[], displays: readonly string[], inWindow: (ms: number) => boolean): { cls: VolClass; ratio: number | null; samples: number } {
  const ratios: number[] = [];
  for (const r of rows) {
    if (!displays.includes(r.inst.display)) continue;
    const a = r.tfs.H1;
    if (!usable(a) || !fin(a.atr) || a.atr <= 0) continue;
    for (const b of (a.chart ?? []) as readonly ChartBar[]) if (inWindow(b.t)) ratios.push((b.h - b.l) / a.atr);
  }
  if (ratios.length < 5) return { cls: 'UNKNOWN', ratio: null, samples: ratios.length };
  const ratio = ratios.reduce((x, y) => x + y, 0) / ratios.length;
  return { cls: ratio >= 1.2 ? 'HIGH' : ratio <= 0.8 ? 'LOW' : 'MODERATE', ratio, samples: ratios.length };
}
