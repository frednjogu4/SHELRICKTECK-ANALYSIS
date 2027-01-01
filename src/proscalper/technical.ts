/*
 * TECHNICAL SIGNAL card for any market — the Gold monitor's card, for every market.
 *
 * The reading is the app's existing M1 / M5 / H1 technical scan (state.mktScan in
 * main.js: the same deterministic analysis and 2-of-3 decision the Gold monitor and
 * the Market Scanner use). This module only turns one reading into what a card shows;
 * it computes no signal of its own and never fills a gap with an estimate:
 *
 *   BUY / SELL     the scan's confirmed reading; confidence = the live score of that
 *                  reading (moved by the price since it was read) or the scan's own score
 *   WAIT           no confirmation; the scan's score as read; a lean up / down when the
 *                  scan reports one
 *   DAILY          index markets: daily context only, no score and no levels
 *   STALE / NO DATA / UNAVAILABLE   no current reading — no signal and no score
 *   INVALID DATA                    candle/indicator integrity failure — never shown as WAIT
 *   SCANNING / SCAN FAILED          nothing read yet
 *
 * Entry / stop / targets belong to a BUY or SELL only (a WAIT carries placeholder
 * numbers that are never shown). Analysis only — no order path.
 */

export type TechState = 'BUY' | 'SELL' | 'WAIT' | 'DAILY' | 'STALE' | 'NO DATA' | 'UNAVAILABLE' | 'INVALID DATA' | 'SCANNING' | 'SCAN FAILED';
export type TechTone = 'buy' | 'sell' | 'wait' | 'muted';

/** The fields of a scan reading this card reads (everything else is ignored). */
export interface TechReading {
  readonly symbol?: string;
  readonly signal?: string;
  readonly bias?: string;
  readonly confidence?: number | string | null;
  readonly entry?: number | string | null;
  readonly stop_loss?: number | string | null;
  readonly tp1?: number | string | null;
  readonly tp2?: number | string | null;
  readonly mtf_signal?: string;
  readonly maStrategy?: unknown;
  readonly maStrategyTimeframe?: string;
  readonly votes?: string;
  readonly wait_reason?: string;
  readonly wait_detail?: string;
  readonly error?: string;
  readonly detail?: string;
  readonly data_state?: string;
  readonly data_ok?: boolean;
  readonly model?: string;
  readonly source?: string;
  readonly data_source?: string;
  readonly ts?: number;
  readonly updatedAt?: number | string;
  readonly candle_close?: number;
  readonly price?: number | null;
  /** Per-timeframe readings + every gate outcome (server/lib/gateddecision.js signalDiagnostics), when the surface supplied it. */
  readonly diagnostics?: Readonly<Record<string, unknown>> | null;
}

export interface TechInput {
  readonly symbol: string;
  readonly name: string;
  readonly category: string;
  readonly digits: number;
  /** The scan reading after the app's freshness check (currentFallbackReading), or null. */
  readonly reading: TechReading | null;
  /** True when the last scan as a whole failed. */
  readonly scanFailed: boolean;
  /** Live score of a BUY / SELL reading (null = use the scan's own score). */
  readonly liveScore: number | null;
  /** The sentence beside the score (how the price moved since the reading), '' when none. */
  readonly note: string;
}

export interface TechLevels { readonly entry: number; readonly stop: number; readonly tp1: number; readonly tp2: number | null }

export interface TechCard {
  readonly symbol: string;
  readonly name: string;
  readonly category: string;
  readonly digits: number;
  readonly state: TechState;
  /** The big word on the card: BUY, SELL, WAIT, or — when there is no current reading. */
  readonly signal: 'BUY' | 'SELL' | 'WAIT' | '—';
  /** The small badge beside TECHNICAL SIGNAL. */
  readonly badge: string;
  readonly tone: TechTone;
  /** 0–100, or null when the reading carries no score. Evidence measure, not a probability. */
  readonly confidence: number | null;
  readonly confidenceLive: boolean;
  readonly lean: 'up' | 'down' | null;
  /** "M1 / M5 / H1 · <mtf> · <source>" */
  readonly votes: string;
  readonly maStrategy?: unknown;
  readonly maStrategyTimeframe?: string;
  readonly reason: string;
  readonly note: string;
  readonly source: string;
  readonly updatedAt: number | null;
  /** Unix seconds of the 5-minute close the reading was made at, or null. */
  readonly candleClose: number | null;
  readonly levels: TechLevels | null;
  /** Diagnostics payload carried through untouched for the detail panel, or null. */
  readonly diagnostics: Readonly<Record<string, unknown>> | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
};
const pos = (v: unknown): number | null => { const n = num(v); return n !== null && n > 0 ? n : null; };
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const WAIT_SHORT: Readonly<Record<string, string>> = {
  MTF_CONFLICT: 'timeframes disagree', MTF_NO_ALIGNMENT: 'no alignment', MTF_LEAN_NOT_CONFIRMED: 'lean not confirmed',
  INSUFFICIENT_CANDLES: 'not enough candles', STALE_DATA: 'stale feed', FEED_ERROR: 'feed error', INVALID_DATA: 'invalid candle or indicator data'
};

export function techCardOf(inp: TechInput): TechCard {
  const r = inp.reading;
  const tf = typeof r?.maStrategyTimeframe === 'string' ? r.maStrategyTimeframe.toUpperCase() : '';
  const strategy = r?.maStrategy && !r.error ? { maStrategy: r.maStrategy, ...(['M1', 'M5', 'M15', 'H1', 'D1'].includes(tf) ? { maStrategyTimeframe: tf } : {}) } : {};
  const base = { symbol: inp.symbol, name: inp.name, category: inp.category, digits: inp.digits, ...strategy };
  const diag = r && r.diagnostics && typeof r.diagnostics === 'object' && !Array.isArray(r.diagnostics) ? r.diagnostics : null;
  const empty = (state: TechState, badge: string, reason: string, source = ''): TechCard => ({
    ...base, state, signal: '—', badge, tone: 'muted', confidence: null, confidenceLive: false, lean: null,
    votes: 'M1 / M5 / H1 · no reading', reason, note: '', source, updatedAt: null, candleClose: null, levels: null, diagnostics: diag
  });
  if (!r) return inp.scanFailed ? empty('SCAN FAILED', 'SCAN FAILED', 'The last scan could not be completed; it is retried automatically.') : empty('SCANNING', 'SCANNING', 'The first scan of this market is in progress.');
  const source = String(r.data_source || r.source || 'source unavailable');
  if (r.error) {
    const st = String(r.data_state || '');
    const state: TechState = st === 'stale' || r.error === 'STALE_DATA' ? 'STALE' : st === 'unavailable' ? 'UNAVAILABLE' : 'NO DATA';
    return empty(state, state, String(r.detail || 'No verified candle data; the reading resumes when a supported feed is available.'), source);
  }
  const updatedAt = num(r.ts) ?? (typeof r.updatedAt === 'string' ? (Number.isFinite(Date.parse(r.updatedAt)) ? Date.parse(r.updatedAt) : null) : num(r.updatedAt));
  const candleClose = pos(r.candle_close);
  const votes = 'M1 / M5 / H1 · ' + (r.mtf_signal || 'no confirmation') + ' · ' + source;
  if (r.model === 'technical-daily' || r.data_state === 'daily') {
    return {
      ...base, state: 'DAILY', signal: 'WAIT', badge: 'DAILY', tone: 'muted', confidence: null, confidenceLive: false,
      lean: r.bias === 'bullish' ? 'up' : r.bias === 'bearish' ? 'down' : null,
      votes: 'Daily candles · ' + source, reason: String(r.wait_detail || 'Daily index data is context only: no trade-confidence score, entry, stop or target.'),
      note: inp.note, source, updatedAt, candleClose, levels: null, diagnostics: diag
    };
  }
  const sig = String(r.signal || '').toUpperCase();
  const own = num(r.confidence);
  if (sig === 'BUY' || sig === 'SELL') {
    const entry = pos(r.entry), stop = pos(r.stop_loss), tp1 = pos(r.tp1), tp2 = pos(r.tp2);
    const live = inp.liveScore !== null && Number.isFinite(inp.liveScore);
    const score = live ? inp.liveScore : own;
    return {
      ...base, state: sig, signal: sig, badge: sig, tone: sig === 'BUY' ? 'buy' : 'sell',
      confidence: score === null ? null : clamp(score), confidenceLive: live && score !== own, lean: null,
      votes, reason: 'Multi-timeframe confirmation: ' + (r.votes || r.mtf_signal || 'confirmed'), note: inp.note, source, updatedAt, candleClose,
      levels: entry !== null && stop !== null && tp1 !== null ? { entry, stop, tp1, tp2 } : null, diagnostics: diag
    };
  }
  /* Integrity failure is its own final state — never an ordinary WAIT with a score (Phase 7). */
  if (String(r.wait_reason || '') === 'INVALID_DATA') {
    return {
      ...base, state: 'INVALID DATA', signal: '—', badge: 'INVALID DATA', tone: 'muted',
      confidence: null, confidenceLive: false, lean: null, votes,
      reason: String(r.wait_detail || 'Candle or indicator integrity failure; nothing was inferred.'),
      note: '', source, updatedAt, candleClose, levels: null, diagnostics: diag
    };
  }
  const lean = r.bias === 'bullish' ? 'up' : r.bias === 'bearish' ? 'down' : null;
  const why = WAIT_SHORT[String(r.wait_reason || '')];
  const partial = r.data_ok === false ? ' Some timeframes lack data, so it cannot be confirmed.' : '';
  return {
    ...base, state: 'WAIT', signal: 'WAIT', badge: 'WAIT', tone: 'wait',
    confidence: own === null ? null : clamp(own), confidenceLive: false, lean,
    votes, reason: (why ? why[0]!.toUpperCase() + why.slice(1) + ': ' : '') + String(r.wait_detail || 'No 2-of-3 timeframe confirmation.') + partial,
    note: '', source, updatedAt, candleClose, levels: null, diagnostics: diag
  };
}

/** Order on a grid: BUY / SELL by confidence, then WAIT with a lean, WAIT, daily context, no data, scanning. */
export function techRank(c: TechCard): number {
  const base = c.state === 'BUY' || c.state === 'SELL' ? 0 : c.state === 'WAIT' ? (c.lean ? 1000 : 2000) : c.state === 'DAILY' ? 3000 : c.state === 'SCANNING' || c.state === 'SCAN FAILED' ? 5000 : 4000;
  return base + (100 - (c.confidence ?? 0));
}

export type TechFilter = 'all' | 'bull' | 'bear' | 'wait' | 'nodata';
export function techMatches(c: TechCard, f: TechFilter, q: string): boolean {
  const okF = f === 'all' || (f === 'bull' && (c.state === 'BUY' || c.lean === 'up')) || (f === 'bear' && (c.state === 'SELL' || c.lean === 'down'))
    || (f === 'wait' && (c.state === 'WAIT' || c.state === 'DAILY')) || (f === 'nodata' && (c.signal === '—'));
  const s = q.trim().toLowerCase();
  return okF && (!s || `${c.symbol} ${c.name} ${c.category} ${c.state}`.toLowerCase().includes(s));
}

/** Counts for a summary line. */
export function techSummary(cards: readonly TechCard[]): { buy: number; sell: number; wait: number; daily: number; none: number; scanning: number } {
  const out = { buy: 0, sell: 0, wait: 0, daily: 0, none: 0, scanning: 0 };
  for (const c of cards) {
    if (c.state === 'BUY') out.buy++; else if (c.state === 'SELL') out.sell++; else if (c.state === 'WAIT') out.wait++;
    else if (c.state === 'DAILY') out.daily++; else if (c.state === 'SCANNING' || c.state === 'SCAN FAILED') out.scanning++; else out.none++;
  }
  return out;
}
