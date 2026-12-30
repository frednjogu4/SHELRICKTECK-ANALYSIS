/*
 * Watchlist terminal — pure model. No DOM, no network, no clock of its own.
 *
 * Rows are the Command Centre's rows (src/command/model.ts buildRow: daily
 * figures from closed H1 candles, D1/H4/H1 trend rule, ATR volatility class,
 * RSI from H1, the engine's signal cell) plus the MT5 bridge's own bid / ask
 * when the PC bridge is connected. Every derived figure here follows a rule
 * written next to it (and in docs/WATCHLIST.md). Anything that cannot be
 * computed from real data is null and shown as "—".
 */
import type { ChartBar, EngineTf, LiveQuote, MatrixCell, TfAnalysis, Trend, VolClass } from '../command/types.ts';
import { buildRow, matrixCell, alignment, usable, QUOTE_FRESH_MS, fmtPrice, type SignalCellLike, type WatchRow } from '../command/model.ts';
import { fxWeekOpen } from '../command/sessions.ts';
import { marketHoliday } from '../../server/lib/markethours.js';
import type { Reading } from '../command/types.ts';
import type { AssetTab, BrokerQuote, Instrument, SignalFilter, SortKey, WatchSettings } from './types.ts';
import { MONITOR_TFS } from './types.ts';
import { norm } from './universe.ts';

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/* ------------------------------------------------------------ rows */

export type MarketState = 'OPEN' | 'CLOSED' | 'STALE' | 'NO QUOTE' | 'NO PROVIDER' | 'BROKER DISABLED';

export interface WRow {
  readonly base: WatchRow;
  readonly inst: Instrument;
  readonly display: string;
  /** Bid / ask: the MT5 bridge's own quote when fresh, else the page stream's two-sided quote (index CFDs via the bridge), else null. */
  readonly bid: number | null;
  readonly ask: number | null;
  readonly spread: number | null;
  /** Spread in broker points (ask − bid) / point, when the point size is known. */
  readonly spreadPts: number | null;
  readonly quoteSource: 'MT5' | 'FEED' | 'NONE';
  readonly brokerSymbol: string | null;
  /** Last price: the public stream's price, else the broker mid. */
  readonly last: number | null;
  readonly lastAt: number;
  readonly fresh: boolean;
  readonly change: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly dailyBasis: string;
  readonly market: MarketState;
  readonly marketDetail: string;
  readonly spark: readonly number[] | null;
  /** ATR(14) of H1 as a percentage of the last H1 close. */
  readonly atrPct: number | null;
  readonly strength: TrendStrength | null;
  readonly alerts: number;
  readonly favourite: boolean;
  readonly listIndex: number;
}

export interface TrendStrength { readonly agree: number; readonly read: number; readonly emaAtr: number | null; readonly score: number }

export interface RowFacts {
  readonly inst: Instrument;
  readonly quote: LiveQuote;
  readonly broker: BrokerQuote | null;
  readonly tfs: Partial<Record<EngineTf, TfAnalysis | null>>;
  readonly reading: Reading | null;
  readonly cell: SignalCellLike | null;
  readonly favourite: boolean;
  readonly loading: boolean;
  readonly alerts: number;
  readonly listIndex: number;
  readonly now: number;
}

/** The 48 most recent closed H1 closes (the same candles the H1 analysis used; no separate chart subscription). */
export function sparkline(h1: TfAnalysis | null | undefined, points = 48): number[] | null {
  if (!usable(h1) || !Array.isArray(h1.chart)) return null;
  const closes = (h1.chart as readonly ChartBar[]).map(b => b.c).filter(fin);
  return closes.length >= 2 ? closes.slice(-points) : null;
}

/**
 * Trend strength (Market movers → Strongest trends). Rule: only markets whose
 * D1/H4/H1 trend is BULLISH or BEARISH; `agree` = how many of D1, H4, H1 have
 * that trend; ties are broken by the H1 distance of the close from EMA 50
 * measured in ATRs (signed with the trend). score = agree × 10 + clamp(emaAtr, 0, 9.9).
 */
export function trendStrength(trend: Trend, tfs: Partial<Record<EngineTf, TfAnalysis | null>>): TrendStrength | null {
  if (trend !== 'BULLISH' && trend !== 'BEARISH') return null;
  const want = trend === 'BULLISH' ? 'UPTREND' : 'DOWNTREND';
  const read = (['D1', 'H4', 'H1'] as const).filter(tf => usable(tfs[tf]));
  const agree = read.filter(tf => (tfs[tf] as TfAnalysis).trend === want).length;
  const h1 = tfs.H1;
  let emaAtr: number | null = null;
  if (usable(h1) && fin(h1.ema50) && fin(h1.atr) && h1.atr > 0) {
    const close = fin(h1.price) ? h1.price : null;
    if (close !== null) emaAtr = ((close - h1.ema50) / h1.atr) * (trend === 'BULLISH' ? 1 : -1);
  }
  const score = agree * 10 + Math.max(0, Math.min(9.9, emaAtr ?? 0));
  return { agree, read: read.length, emaAtr, score };
}

function atrPercent(h1: TfAnalysis | null | undefined): number | null {
  if (!usable(h1) || !fin(h1.atr) || !fin(h1.price) || h1.price <= 0) return null;
  return (h1.atr / h1.price) * 100;
}

/** Market state of a row. FX, metals and indices follow the FX week (Sun 22:00 – Fri 22:00 UTC); crypto trades every day; a broker trade mode of 0 means disabled. */
export function marketState(inst: Instrument, fresh: boolean, lastAt: number, broker: BrokerQuote | null, now: number): { state: MarketState; detail: string } {
  if (!inst.symbol && !(broker && fresh)) return { state: 'NO PROVIDER', detail: inst.unavailableReason + (inst.aliases.length ? ' On the PC, the MT5 bridge is asked for ' + inst.aliases.join(' / ') + '.' : '') };
  if (broker && broker.tradeMode === 0) return { state: 'BROKER DISABLED', detail: 'Trading is disabled for ' + broker.symbol + ' on this MT5 server.' };
  const weekOpen = inst.asset === 'Crypto' || inst.asset === 'Synthetics' ? true : fxWeekOpen(now);
  const holiday = weekOpen ? null : marketHoliday('forex', now);
  /* The holiday calendar is typical, not the broker's own: a market that is really ticking is not called closed. */
  if (holiday && !fresh) return { state: 'CLOSED', detail: holiday.name + ': the market is closed. Prices are the last ticks before the close.' };
  if (!weekOpen && !holiday) return { state: 'CLOSED', detail: 'Weekend: the market is closed. Prices are the last ticks before the close.' };
  if (!lastAt) return { state: 'NO QUOTE', detail: inst.publicFeed ? 'No tick received from the price stream yet.' : 'No public price stream for this market. Bid / ask come from the MT5 bridge on the PC.' };
  if (!fresh) return { state: 'STALE', detail: 'Last tick ' + Math.round((now - lastAt) / 1000) + ' s ago (older than 60 s).' };
  return { state: 'OPEN', detail: inst.symbol ? 'Live' : 'MT5 broker quote only (' + (broker?.symbol ?? '') + '): no candle provider, so no trend, RSI or signal.' };
}

export function buildWRow(f: RowFacts): WRow {
  const base = buildRow({ inst: f.inst, quote: f.quote, tfs: f.tfs, reading: f.reading, cell: f.cell, favourite: f.favourite, loading: f.loading, now: f.now });
  const b = f.broker && f.now - f.broker.at <= QUOTE_FRESH_MS ? f.broker : null;
  let bid: number | null = null, ask: number | null = null, source: WRow['quoteSource'] = 'NONE';
  if (b) { bid = b.bid; ask = b.ask; source = 'MT5'; }
  else if (f.quote.bid !== null && f.quote.ask !== null && base.quoteFresh) { bid = f.quote.bid; ask = f.quote.ask; source = 'FEED'; }
  const spread = bid !== null && ask !== null && ask >= bid ? ask - bid : null;
  const point = b?.point ?? Math.pow(10, -f.inst.digits);
  const spreadPts = spread !== null && point > 0 ? Math.round((spread / point) * 10) / 10 : null;
  const feedLast = base.quoteFresh ? f.quote.price : null;
  const last = feedLast ?? (b ? (b.bid + b.ask) / 2 : f.quote.price);
  const lastAt = feedLast !== null ? f.quote.at : b ? b.at : f.quote.at;
  const fresh = (feedLast !== null) || !!b;
  /* Daily figures: the broker's own day high / low / change when the bridge reports them, else the H1 rule of the Command Centre. */
  const brokerDay = b && (fin(b.dayHigh) || fin(b.changePct));
  const change = brokerDay && fin(b.changePct) ? b.changePct : base.daily.change;
  const high = brokerDay && fin(b.dayHigh) ? b.dayHigh : base.daily.high;
  const low = brokerDay && fin(b.dayLow) ? b.dayLow : base.daily.low;
  const ms = marketState(f.inst, fresh, lastAt, b ?? f.broker, f.now);
  return {
    base, inst: f.inst, display: f.inst.display, bid, ask, spread, spreadPts, quoteSource: source, brokerSymbol: f.broker?.symbol ?? null,
    last: fin(last) ? last : null, lastAt, fresh, change, high, low,
    dailyBasis: brokerDay ? 'MT5 broker day statistics (' + (b as BrokerQuote).symbol + ')' : base.daily.basis,
    market: ms.state, marketDetail: ms.detail,
    spark: sparkline(f.tfs.H1), atrPct: atrPercent(f.tfs.H1), strength: trendStrength(base.trend, f.tfs),
    alerts: f.alerts, favourite: f.favourite, listIndex: f.listIndex
  };
}

/* ------------------------------------------------------------ filters & sorting */

export interface Filters { readonly query: string; readonly tab: AssetTab; readonly trend: 'ALL' | Trend; readonly vol: 'ALL' | VolClass; readonly signal: SignalFilter }
export const DEFAULT_FILTERS: Filters = { query: '', tab: 'ALL', trend: 'ALL', vol: 'ALL', signal: 'ALL' };

export function signalGroup(sig: string): SignalFilter {
  return sig === 'BUY' ? 'BUY' : sig === 'SELL' ? 'SELL' : sig === 'WAIT' ? 'WAIT' : 'OTHER';
}

/** Search text of an instrument: display, app symbol, name, asset class and the broker symbol when known. */
export function matchesQuery(inst: Instrument, brokerSymbol: string | null, query: string): boolean {
  const q = norm(query);
  if (!q) return true;
  const hay = [inst.display, inst.symbol ?? '', inst.name, inst.asset, brokerSymbol ?? '', ...inst.aliases].map(norm);
  return hay.some(h => h.includes(q));
}

export function filterRows(rows: readonly WRow[], f: Filters): WRow[] {
  return rows.filter(r => {
    if (f.tab !== 'ALL' && r.inst.asset !== f.tab) return false;
    if (f.trend !== 'ALL' && r.base.trend !== f.trend) return false;
    if (f.vol !== 'ALL' && r.base.vol !== f.vol) return false;
    if (f.signal !== 'ALL' && signalGroup(r.base.signal) !== f.signal) return false;
    return matchesQuery(r.inst, r.brokerSymbol, f.query);
  });
}

const TREND_RANK: Readonly<Record<Trend, number>> = { BULLISH: 3, SIDEWAYS: 2, BEARISH: 1, UNKNOWN: 0 };
const VOL_RANK: Readonly<Record<VolClass, number>> = { HIGH: 3, MODERATE: 2, LOW: 1, UNKNOWN: 0 };
const SIG_RANK: Readonly<Record<string, number>> = { BUY: 3, WAIT: 2, SELL: 1 };

function sortValue(r: WRow, key: SortKey): number | string | null {
  switch (key) {
    case 'list': return r.listIndex;
    case 'symbol': return r.display;
    case 'bid': return r.bid;
    case 'ask': return r.ask;
    case 'spread': return r.spreadPts;
    case 'last': return r.last;
    case 'change': return r.change;
    case 'high': return r.high;
    case 'low': return r.low;
    case 'trend': return r.base.trend === 'UNKNOWN' ? null : TREND_RANK[r.base.trend];
    case 'rsi': return r.base.rsi;
    case 'vol': return r.base.volRatio ?? (r.base.vol === 'UNKNOWN' ? null : VOL_RANK[r.base.vol]);
    case 'signal': return SIG_RANK[r.base.signal] ?? null;
    case 'spark': return r.spark && r.spark.length >= 2 ? ((r.spark[r.spark.length - 1] as number) - (r.spark[0] as number)) / (r.spark[0] as number) : null;
    default: return null;
  }
}

/** Sort rows; unknown values always sort last, whatever the direction. */
export function sortRows(rows: readonly WRow[], key: SortKey, dir: 'asc' | 'desc'): WRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  return rows.slice().sort((a, b) => {
    const ka = sortValue(a, key), kb = sortValue(b, key);
    if (ka === null && kb === null) return a.listIndex - b.listIndex;
    if (ka === null) return 1;
    if (kb === null) return -1;
    const c = typeof ka === 'string' && typeof kb === 'string' ? ka.localeCompare(kb) : (ka as number) - (kb as number);
    return c !== 0 ? sign * c : a.listIndex - b.listIndex;
  });
}

/* ------------------------------------------------------------ summary & movers */

export interface Summary {
  readonly total: number;
  readonly withData: number;
  readonly trendRead: number;
  readonly bullish: number;
  readonly bearish: number;
  readonly activeAlerts: number;
  readonly topMover: WRow | null;
  readonly latestTick: number;
}

export function summary(rows: readonly WRow[], activeAlerts: number): Summary {
  const read = rows.filter(r => r.base.trend !== 'UNKNOWN');
  const withChange = rows.filter(r => fin(r.change));
  const topMover = withChange.length ? withChange.reduce((m, r) => (Math.abs(r.change as number) > Math.abs(m.change as number) ? r : m)) : null;
  return {
    total: rows.length,
    withData: rows.filter(r => r.last !== null).length,
    trendRead: read.length,
    bullish: read.filter(r => r.base.trend === 'BULLISH').length,
    bearish: read.filter(r => r.base.trend === 'BEARISH').length,
    activeAlerts,
    topMover,
    latestTick: rows.reduce((m, r) => Math.max(m, r.lastAt || 0), 0)
  };
}

export interface Movers { readonly gainers: WRow[]; readonly losers: WRow[]; readonly volatile: WRow[]; readonly trends: WRow[] }

/** Market movers of the selected list (top 5 each). Gainers / losers by daily change; volatility by ATR(14) % of price on H1; trends by trendStrength. */
export function movers(rows: readonly WRow[], n = 5): Movers {
  const withChange = rows.filter(r => fin(r.change));
  return {
    gainers: withChange.filter(r => (r.change as number) > 0).sort((a, b) => (b.change as number) - (a.change as number)).slice(0, n),
    losers: withChange.filter(r => (r.change as number) < 0).sort((a, b) => (a.change as number) - (b.change as number)).slice(0, n),
    volatile: rows.filter(r => fin(r.atrPct)).sort((a, b) => (b.atrPct as number) - (a.atrPct as number)).slice(0, n),
    trends: rows.filter(r => r.strength && r.strength.agree >= 2).sort((a, b) => (b.strength as TrendStrength).score - (a.strength as TrendStrength).score).slice(0, n)
  };
}

/* ------------------------------------------------------------ multi-timeframe monitor */

export interface MonitorRow { readonly display: string; readonly cells: readonly MatrixCell[]; readonly align: ReturnType<typeof alignment> }

/** Each cell is that timeframe's own analysis (matrixCell); a higher timeframe is never inferred from a lower one. */
export function monitorRow(display: string, tfs: Partial<Record<EngineTf, TfAnalysis | null>>, loading: (tf: EngineTf) => boolean): MonitorRow {
  const cells = MONITOR_TFS.map(tf => matrixCell(tfs[tf] ?? null, loading(tf)));
  return { display, cells, align: alignment(cells) };
}

/* ------------------------------------------------------------ instrument detail */

export interface DetailFacts {
  readonly tf: EngineTf;
  readonly analysis: TfAnalysis | null;
  readonly rsi: number | null;
  readonly ema20: number | null; readonly ema50: number | null; readonly ema200: number | null;
  readonly macd: { readonly line: number | null; readonly signal: number | null; readonly histogram: number | null } | null;
  readonly atr: number | null;
  readonly bb: { readonly upper: number | null; readonly mid: number | null; readonly lower: number | null } | null;
  readonly support: readonly number[];
  readonly resistance: readonly number[];
  readonly momentum: { readonly label: string; readonly detail: string };
  readonly volume: { readonly label: string; readonly detail: string };
  readonly structure: string;
  readonly monitor: MonitorRow;
}

/**
 * Momentum rule: MACD histogram sign and slope over the last two closed bars,
 * with RSI zone: histogram > 0 and rising = "Bullish, strengthening";
 * > 0 falling = "Bullish, fading"; mirrored for < 0; RSI ≥ 70 / ≤ 30 adds
 * "overbought" / "oversold".
 */
export function momentum(a: TfAnalysis | null): { label: string; detail: string } {
  if (!usable(a)) return { label: '—', detail: 'No analysis for this timeframe yet.' };
  const bars = Array.isArray(a.chart) ? (a.chart as readonly ChartBar[]) : [];
  const hs = bars.map(b => b.macdHist).filter(fin);
  const h = hs.length ? (hs[hs.length - 1] as number) : (a.macd && fin(a.macd.histogram) ? a.macd.histogram : null);
  const p = hs.length >= 2 ? (hs[hs.length - 2] as number) : null;
  if (h === null) return { label: '—', detail: 'MACD needs more closed candles.' };
  const dir = h > 0 ? 'Bullish' : h < 0 ? 'Bearish' : 'Flat';
  const slope = p === null ? '' : Math.abs(h) > Math.abs(p) ? ', strengthening' : Math.abs(h) < Math.abs(p) ? ', fading' : '';
  const rsi = fin(a.rsi) ? a.rsi : null;
  const zone = rsi === null ? '' : rsi >= 70 ? ' · overbought' : rsi <= 30 ? ' · oversold' : '';
  return { label: dir + slope + zone, detail: 'MACD histogram ' + h.toPrecision(3) + (p !== null ? ' (previous ' + p.toPrecision(3) + ')' : '') + (rsi !== null ? ' · RSI ' + rsi.toFixed(1) : '') };
}

/** Volume Analysis Engine read for the detail pane (declared kind; honest when unavailable). */
export function volumeFacts(a: TfAnalysis | null): { label: string; detail: string } {
  const v = a?.volume;
  if (!usable(a) || !v || typeof v !== 'object') return { label: '—', detail: 'No volume block on this analysis yet.' };
  const kind = typeof v.kindLabel === 'string' && v.kindLabel ? v.kindLabel : typeof v.kind === 'string' && v.kind ? v.kind : 'Volume unavailable';
  if (v.available !== true) return { label: kind, detail: 'Profile/imbalance withheld; Fair Value Gap geometry is on the Signal Analyzer.' };
  const d = v.imbalance?.deltaPct20;
  const bias = typeof v.imbalance?.imbalanceBias === 'string' ? v.imbalance.imbalanceBias.toLowerCase() : null;
  const ub = v.fvg?.unfilledBullish, us = v.fvg?.unfilledBearish;
  const parts = [kind + (v.stale === true ? ' · stale candles' : '')];
  if (typeof d === 'number' && Number.isFinite(d)) parts.push(`delta ${d > 0 ? '+' : ''}${d.toFixed(1)}%${bias ? ' ' + bias : ''}`);
  if (typeof ub === 'number' || typeof us === 'number') parts.push(`FVG ${typeof ub === 'number' ? ub : 0}↑ / ${typeof us === 'number' ? us : 0}↓ unfilled`);
  return { label: parts.join(' · '), detail: 'From the Volume Analysis Engine on closed candles; see Sniper Command Centre → Volume Intelligence.' };
}

export function detailFacts(tf: EngineTf, tfs: Partial<Record<EngineTf, TfAnalysis | null>>, chartAnalysis: TfAnalysis | null, display: string, loading: (tf: EngineTf) => boolean): DetailFacts {
  const a = usable(chartAnalysis) ? chartAnalysis : null;
  return {
    tf, analysis: chartAnalysis,
    rsi: a && fin(a.rsi) ? a.rsi : null,
    ema20: a && fin(a.ema20) ? a.ema20 : null, ema50: a && fin(a.ema50) ? a.ema50 : null, ema200: a && fin(a.ema200) ? a.ema200 : null,
    macd: a?.macd ?? null, atr: a && fin(a.atr) ? a.atr : null, bb: a?.bb ?? null,
    support: (a?.support ?? []).filter(fin).slice(0, 3), resistance: (a?.resistance ?? []).filter(fin).slice(0, 3),
    momentum: momentum(a), volume: volumeFacts(a), structure: a?.structure ? String(a.structure) : '—',
    monitor: monitorRow(display, tfs, loading)
  };
}

/* ------------------------------------------------------------ formatting */

export function digitsFor(inst: Instrument, broker: BrokerQuote | null, s: Pick<WatchSettings, 'precision'>): number {
  const d = broker && fin(broker.digits) ? broker.digits : inst.digits;
  return Math.max(0, s.precision === 'reduced' && d >= 3 ? d - 1 : d);
}
export function px(v: number | null | undefined, digits: number): string { return fmtPrice(v, digits); }
