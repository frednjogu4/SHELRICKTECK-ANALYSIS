/*
 * Sniper Desk — pure 5-second heartbeat, live signal classification and alert-diff model.
 *
 * This module owns NO timer, NO DOM and NO network call. It is the testable core of the automatic
 * Sniper Desk update architecture (src/sniperdesk/scanner.ts owns the single 5-second timer):
 *
 *  - quoteFrom()        validates a broker quote and grades its freshness (LIVE / DELAYED / STALE / UNAVAILABLE).
 *                       A cached or historical price is never presented as LIVE.
 *  - signalCategory()   derives STRONG BUY / BUY / STRONG SELL / SELL / WAIT / INVALIDATED / EXPIRED
 *                       from the existing decision's measurable evidence and a fresh broker quote.
 *                       Stale or missing quotes can never produce an executable category.
 *  - dedupeSignals()    prevents duplicate signals for the same instrument, direction, timeframe and setup.
 *  - rankLiveSignals()  orders independently by quality; never forces a direction.
 *  - alertDiff()        emits each signal / price / connection / scanner / execution event once.
 *  - scanDue()          single-flight, backoff-aware decision about whether a full rescan is needed.
 *
 * All prices, levels and scores are those of the existing decision engine (decision.ts) and the broker
 * quote service. No synthetic price, confidence percentage or successful broker state is created here.
 */
import type { SniperDecision } from './decision.ts';

export const HEARTBEAT_MS = 5_000;
export const QUOTE_LIVE_MS = 15_000;
export const QUOTE_DELAYED_MS = 300_000;
/** Minimum measured model score for a STRONG category (never a probability of profit). */
export const STRONG_CONFIDENCE = 70;
/** Minimum supporting evidence lines for a STRONG category. */
export const STRONG_SUPPORT = 4;

export type QuoteFreshness = 'LIVE' | 'DELAYED' | 'STALE' | 'UNAVAILABLE';
export type ConnectionHealth = 'CONNECTED' | 'DEGRADED' | 'CONNECTION_LOST' | 'UNKNOWN';
export type SignalCategory =
  | 'STRONG_BUY' | 'BUY' | 'STRONG_SELL' | 'SELL' | 'WAIT' | 'INVALIDATED' | 'EXPIRED' | 'UNAVAILABLE';
export type SignalSide = 'BUY' | 'SELL' | 'WAIT' | null;

export interface LiveQuote {
  readonly display: string;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly spread: number | null;
  readonly spreadPoints: number | null;
  readonly at: number | null;
  readonly freshness: QuoteFreshness;
  readonly ageMs: number | null;
  readonly error: string | null;
}

export interface SignalView {
  readonly display: string;
  readonly symbol: string;
  readonly category: SignalCategory;
  readonly side: SignalSide;
  /** True only for a live broker quote plus a current, complete directional decision. */
  readonly executable: boolean;
  readonly decision: SniperDecision | null;
  readonly price: number | null;
  readonly entry: number | null;
  readonly sl: number | null;
  readonly tp1: number | null;
  readonly tp2: number | null;
  readonly rr: number | null;
  readonly confidence: number | null;
  readonly timeframe: string;
  readonly mtf: string;
  readonly spreadPoints: number | null;
  readonly quoteFreshness: QuoteFreshness;
  readonly signalAt: number | null;
  readonly expiresAt: number | null;
  readonly ageMs: number | null;
  readonly reasons: readonly string[];
  readonly rejectReasons: readonly string[];
  readonly setupKey: string;
}

export type AlertKind =
  | 'NEW_BUY' | 'NEW_SELL' | 'INVALIDATED' | 'EXPIRED'
  | 'ENTRY_REACHED' | 'TP1_REACHED' | 'TP2_REACHED' | 'SL_OBSERVED'
  | 'BROKER_DISCONNECTED' | 'SCANNER_FAILURE' | 'EXECUTION_REJECTION' | 'STOP_ACTIVATED';

export interface AlertEvent {
  readonly key: string;
  readonly kind: AlertKind;
  readonly display: string;
  readonly direction: string;
  readonly message: string;
  readonly at: number;
  readonly price: number | null;
}

export interface CategoryConfig {
  readonly now: number;
  readonly quote: LiveQuote | null;
  /** Maximum allowed spread in points; null means no configurable ceiling (quote freshness still applies). */
  readonly maxSpreadPoints?: number | null;
  /** Minimum reward to risk required to allow an executable signal. */
  readonly minRR?: number;
  readonly strongConfidence?: number;
  readonly strongSupport?: number;
  readonly stopped?: boolean;
  /** Broker quote transport has failed on consecutive heartbeats; blocks executability immediately. */
  readonly connectionLost?: boolean;
}

export interface CategoryResult {
  readonly category: SignalCategory;
  readonly side: SignalSide;
  readonly executable: boolean;
  readonly reasons: readonly string[];
  readonly rejectReasons: readonly string[];
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pos = (v: unknown): v is number => fin(v) && (v as number) > 0;
const round = (v: number, digits = 8) => Number(v.toFixed(digits));

/** Grade the age of a broker timestamp against `now` — shared LIVE (<15 s) / DELAYED (<5 min) / STALE rule. */
export function gradeFreshness(at: number | null, now: number): QuoteFreshness {
  if (at === null || !fin(at) || at <= 0) return 'UNAVAILABLE';
  const age = now - at;
  if (age < -QUOTE_LIVE_MS) return 'STALE'; // far-future clock is never trusted
  if (age < QUOTE_LIVE_MS) return 'LIVE';
  if (age < QUOTE_DELAYED_MS) return 'DELAYED';
  return 'STALE';
}

/**
 * Parse one broker quote reply. Invalid timestamps, crossed pairs and zero prices are rejected,
 * never converted into a plausible number. `point` / `digits` come from the broker spec when present.
 */
export function quoteFrom(raw: unknown, display: string, now: number): LiveQuote {
  const empty: LiveQuote = { display, bid: null, ask: null, spread: null, spreadPoints: null, at: null, freshness: 'UNAVAILABLE', ageMs: null, error: null };
  if (!raw || typeof raw !== 'object') return { ...empty, error: 'No broker quote returned.' };
  const r = raw as Record<string, unknown>;
  const bid = pos(r.bid) ? r.bid : null;
  const ask = pos(r.ask) ? r.ask : null;
  const ts = fin(r.time_msc) ? r.time_msc : fin(r.time) ? r.time * 1000 : null;
  if (bid === null || ask === null || ask < bid) return { ...empty, at: ts, error: typeof r.error === 'string' && r.error ? r.error : 'Crossed or missing bid/ask.' };
  if (ts === null || ts <= 0) return { ...empty, error: 'Quote has no broker timestamp.' };
  const freshness = gradeFreshness(ts, now);
  const spread = round(ask - bid);
  const point = pos(r.point) ? r.point : fin(r.digits) ? Math.pow(10, -Math.max(0, Math.min(8, Math.round(r.digits)))) : null;
  return {
    display, bid, ask, spread,
    spreadPoints: point !== null && point > 0 ? round(spread / point, 1) : fin(r.spread) ? r.spread : null,
    at: ts, freshness, ageMs: Math.max(0, now - ts), error: null
  };
}

/**
 * Parse a batched bridge quote reply `{ quotes: [...] }` keyed by display name.
 * `brokerSymbols` (optional, aligned with `displays`) lets requested/resolved broker names such as
 * `XAUUSDm` map back to their display `XAUUSD`; `unresolved` entries are preserved as quote errors.
 */
export function quoteBatchFrom(reply: unknown, displays: readonly string[], now: number, brokerSymbols?: readonly string[]): Map<string, LiveQuote> {
  const out = new Map<string, LiveQuote>();
  const obj = reply && typeof reply === 'object' ? reply as Record<string, unknown> : {};
  const list = Array.isArray(obj.quotes) ? obj.quotes : [];
  const canon = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const keysOf = (d: string, i: number): ReadonlySet<string> => {
    const broker = brokerSymbols?.[i] ?? '';
    // Exness suffixes (m, pro, raw, ...) are stripped as an additional canonical fallback.
    const stripped = canon(broker).replace(/(m|pro|raw|std|ecn|zero)$/i, '');
    return new Set([canon(d), canon(broker), stripped].filter(Boolean));
  };
  const byDisplay = new Map<string, unknown>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    const names = [q.requested_symbol, q.symbol].filter((v): v is string => typeof v === 'string').map(canon);
    displays.forEach((d, i) => {
      const keys = keysOf(d, i);
      if (names.some(n => keys.has(n))) byDisplay.set(d, item);
    });
  }
  if (Array.isArray(obj.unresolved)) {
    for (const item of obj.unresolved) {
      if (!item || typeof item !== 'object') continue;
      const u = item as Record<string, unknown>;
      const requested = canon(typeof u.requested === 'string' ? u.requested : '');
      const message = typeof u.message === 'string' && u.message ? u.message : 'Symbol unresolved by broker.';
      displays.forEach((d, i) => {
        if (requested && keysOf(d, i).has(requested) && !byDisplay.has(d)) {
          byDisplay.set(d, { error: message });
        }
      });
    }
  }
  for (const d of displays) out.set(d, quoteFrom(byDisplay.get(d) ?? null, d, now));
  return out;
}

/**
 * Derive the live category of one decision. Never upgrades a WAIT, never invents a level or confidence,
 * and never marks an executable signal when the quote is anything other than LIVE.
 */
export function signalCategory(decision: SniperDecision | null, cfg: CategoryConfig): CategoryResult {
  const now = cfg.now, q = cfg.quote;
  const reject: string[] = [];
  if (!decision) return { category: 'UNAVAILABLE', side: null, executable: false, reasons: [], rejectReasons: ['No analysis was returned for this market.'] };
  const strongConfidence = cfg.strongConfidence ?? STRONG_CONFIDENCE;
  const strongSupport = cfg.strongSupport ?? STRONG_SUPPORT;
  const minRR = cfg.minRR ?? 2;
  const reasons = [...decision.supporting];

  // A fresh quote crossing the stop is an observed invalidation — never a broker execution.
  if (q && q.freshness === 'LIVE' && (decision.direction === 'BUY' || decision.direction === 'SELL') && pos(decision.sl)) {
    const price = decision.direction === 'BUY' ? q.bid : q.ask;
    if (price !== null && (decision.direction === 'BUY' ? price <= decision.sl : price >= decision.sl)) {
      const stopNote = 'Live ' + decision.direction + ' price ' + price + ' reached the stop level ' + decision.sl + ' (price observation, not a broker fill).';
      return { category: 'INVALIDATED', side: null, executable: false, reasons, rejectReasons: [stopNote] };
    }
  }
  // Missing/stale essential data is DATA UNAVAILABLE, never WAIT and never EXPIRED: no
  // signal was generated, so there is nothing to wait on or to expire. (decide() marks
  // every such reading with essentialMissing and direction WAIT internally.)
  if (decision.essentialMissing !== null) {
    return { category: 'UNAVAILABLE', side: null, executable: false, reasons,
      rejectReasons: [...new Set([decision.essentialMissing, ...decision.reasons])] };
  }
  const expired = decision.fresh === false || (decision.expiresAt !== null && now > decision.expiresAt);
  if (expired) {
    return { category: 'EXPIRED', side: null, executable: false, reasons, rejectReasons: ['The ' + decision.tf + ' reading has expired; a newer candle closed. Wait for a fresh signal.'] };
  }
  const complete = decision.essentialMissing === null && decision.direction !== 'WAIT'
    && pos(decision.entry) && pos(decision.sl) && pos(decision.tp) && (decision.rr ?? 0) >= minRR;
  const spreadOk = cfg.maxSpreadPoints === null || cfg.maxSpreadPoints === undefined
    ? true : q && q.spreadPoints !== null ? q.spreadPoints <= cfg.maxSpreadPoints : false;
  const dataOk = decision.dataQuality !== 'STALE' && decision.dataQuality !== 'INSUFFICIENT';
  if (!dataOk) reject.push('Market data is stale or insufficient.');
  if (!complete) reject.push(...(decision.reasons.length ? decision.reasons : ['No complete BUY/SELL setup with entry, stop, target and adequate R:R.']));
  if (cfg.connectionLost) reject.push('CONNECTION LOST: broker quote transport failed; no new entry may be taken.');
  if (!cfg.quote || cfg.quote.freshness !== 'LIVE' || cfg.connectionLost) reject.push('STALE DATA: no fresh broker quote, so this reading is not executable.');
  else if (q?.error) reject.push('Quote rejected: ' + q.error + '.');
  if (!spreadOk) reject.push('Spread exceeds the configured maximum (' + String(cfg.maxSpreadPoints) + ' points).');
  if (cfg.stopped) reject.push('Emergency STOP ALL is active; new entries are halted.');

  if (decision.direction !== 'BUY' && decision.direction !== 'SELL') {
    return { category: 'WAIT', side: 'WAIT', executable: false, reasons, rejectReasons: [...decision.reasons, ...reject] };
  }
  if (reject.length) {
    return { category: 'WAIT', side: 'WAIT', executable: false, reasons, rejectReasons: [...decision.reasons, ...reject] };
  }
  // Executable direction from measured evidence only.
  const strong = decision.confidence >= strongConfidence
    && decision.dataQuality === 'FULL'
    && decision.supporting.length >= strongSupport
    && (q?.freshness === 'LIVE') && !cfg.connectionLost
    && (cfg.maxSpreadPoints === null || cfg.maxSpreadPoints === undefined || (q?.spreadPoints ?? Infinity) <= cfg.maxSpreadPoints * 0.6);
  const category: SignalCategory = decision.direction === 'BUY'
    ? strong ? 'STRONG_BUY' : 'BUY'
    : strong ? 'STRONG_SELL' : 'SELL';
  return { category, side: decision.direction, executable: true, reasons, rejectReasons: [] };
}

/** One setup identity: duplicate signals for the same instrument, direction, timeframe and candle are impossible. */
export function setupKey(decision: SniperDecision | null, display: string): string {
  return [display, decision?.tf ?? '', decision?.direction ?? 'WAIT', decision?.at ?? 'na'].join('|');
}

export function dedupeSignals(views: readonly SignalView[]): SignalView[] {
  const seen = new Map<string, SignalView>();
  for (const v of views) {
    const prev = seen.get(v.setupKey);
    if (!prev || categoryRank(v.category) < categoryRank(prev.category)
      || (categoryRank(v.category) === categoryRank(prev.category) && (v.confidence ?? -1) > (prev.confidence ?? -1))) {
      seen.set(v.setupKey, v);
    }
  }
  return [...seen.values()];
}

const CATEGORY_ORDER: readonly SignalCategory[] = ['STRONG_BUY', 'BUY', 'STRONG_SELL', 'SELL', 'WAIT', 'INVALIDATED', 'EXPIRED', 'UNAVAILABLE'];
export const categoryRank = (c: SignalCategory): number => {
  const i = CATEGORY_ORDER.indexOf(c);
  return i < 0 ? CATEGORY_ORDER.length : i;
};

/** Deterministic quality order across independent instruments. */
export function rankLiveSignals(views: readonly SignalView[]): SignalView[] {
  return dedupeSignals(views).sort((a, b) =>
    categoryRank(a.category) - categoryRank(b.category)
    || (b.confidence ?? -1) - (a.confidence ?? -1)
    || (a.ageMs ?? Infinity) - (b.ageMs ?? Infinity)
    || a.display.localeCompare(b.display));
}

export interface DiffInput {
  readonly previous: ReadonlyMap<string, SignalView>;
  readonly current: readonly SignalView[];
  readonly now: number;
  /** Emitted once per connection-loss transition, not every tick. */
  readonly connectionLost?: boolean;
  readonly scannerFailure?: string | null;
  readonly rejection?: { readonly display: string; readonly detail: string } | null;
  readonly stopActivated?: boolean;
  /** Keys of events already emitted in earlier ticks; prevents repeated price / connection alerts. */
  readonly seenKeys?: ReadonlySet<string>;
}

/** Pure diff of two heartbeat states → deduped alert events keyed by setup / observation. */
export function alertDiff(input: DiffInput): AlertEvent[] {
  const out: AlertEvent[] = [];
  const push = (key: string, kind: AlertKind, display: string, direction: string, message: string, price: number | null = null) => {
    if (input.seenKeys?.has(key)) return;
    out.push({ key, kind, display, direction, message, at: input.now, price });
  };
  const now = input.now;
  for (const v of input.current) {
    const prev = input.previous.get(v.display);
    const base = v.setupKey;
    if (!prev) {
      if (v.category === 'STRONG_BUY' || v.category === 'BUY') push('NEW_BUY|' + base, 'NEW_BUY', v.display, 'BUY', v.display + ' · ' + v.category + ' (score ' + v.confidence + '/100) on ' + v.timeframe + '.', v.price);
      else if (v.category === 'STRONG_SELL' || v.category === 'SELL') push('NEW_SELL|' + base, 'NEW_SELL', v.display, 'SELL', v.display + ' · ' + v.category + ' (score ' + v.confidence + '/100) on ' + v.timeframe + '.', v.price);
      continue;
    }
    if (v.category === 'INVALIDATED' && prev.category !== 'INVALIDATED') {
      push('INVALIDATED|' + base, 'INVALIDATED', v.display, prev.side ?? '', v.display + ' · ' + (prev.side ?? 'signal') + ' invalidated at the stop level.', v.price);
    } else if (v.category === 'EXPIRED' && prev.category !== 'EXPIRED') {
      push('EXPIRED|' + base, 'EXPIRED', v.display, prev.side ?? '', v.display + ' · ' + (prev.side ?? 'signal') + ' expired on a newer candle.', v.price);
    }
    // Price observations are emitted once per setup and level, never repeated on subsequent ticks.
    if (v.executable && prev.executable && v.side && pos(v.entry) && v.price !== null) {
      const reachedEntry = v.side === 'BUY' ? v.price <= v.entry : v.price >= v.entry;
      if (reachedEntry) push('ENTRY|' + base, 'ENTRY_REACHED', v.display, v.side, v.display + ' · price reached the suggested entry ' + v.entry + '.', v.price);
      if (pos(v.tp1)) {
        const hitTp1 = v.side === 'BUY' ? v.price >= v.tp1 : v.price <= v.tp1;
        if (hitTp1) push('TP1|' + base, 'TP1_REACHED', v.display, v.side, v.display + ' · TP1 ' + v.tp1 + ' observed on the live feed.', v.price);
      }
      if (pos(v.tp2)) {
        const hitTp2 = v.side === 'BUY' ? v.price >= v.tp2 : v.price <= v.tp2;
        if (hitTp2) push('TP2|' + base, 'TP2_REACHED', v.display, v.side, v.display + ' · TP2 ' + v.tp2 + ' observed on the live feed.', v.price);
      }
    }
    if (prev.side && pos(prev.sl) && v.price !== null) {
      const hitSl = prev.side === 'BUY' ? v.price <= prev.sl : v.price >= prev.sl;
      if (hitSl) push('SL|' + base, 'SL_OBSERVED', v.display, prev.side, v.display + ' · stop ' + prev.sl + ' observed on the live feed (not a broker fill).', v.price);
    }
  }
  if (input.connectionLost) push('CONN|LOST', 'BROKER_DISCONNECTED', '', '', 'Broker market data connection lost; signals are not executable until fresh quotes resume.');
  if (input.scannerFailure) push('SCAN|FAIL|' + input.scannerFailure.slice(0, 60), 'SCANNER_FAILURE', '', '', 'Scanner error: ' + input.scannerFailure.slice(0, 160));
  if (input.rejection) push('ORDER|REJECT|' + input.rejection.display + '|' + input.rejection.detail.slice(0, 60), 'EXECUTION_REJECTION', input.rejection.display, '', 'Execution rejected (' + input.rejection.display + '): ' + input.rejection.detail.slice(0, 160));
  if (input.stopActivated) push('STOP|' + now, 'STOP_ACTIVATED', '', '', 'EMERGENCY STOP ALL active: automated entries halted.');
  return out;
}

export interface ScanDueInput {
  readonly now: number;
  readonly lastScanAt: number | null;
  readonly inFlight: boolean;
  readonly reviewOpen: boolean;
  readonly stopped: boolean;
  readonly selected: number;
  readonly expired: number;
  readonly failed: number;
  readonly stale: number;
  /** Minimum seconds between two full scans when new candles are waiting. */
  readonly minMs?: number;
  /** Backoff after a failed or unreachable scan. */
  readonly retryMs?: number;
  readonly failureStreak?: number;
}

/** Single-flight, backoff-aware rescan decision. Never starts overlapping or storm scans. */
export function scanDue(input: ScanDueInput): { readonly run: boolean; readonly nextAt: number | null; readonly reason: string } {
  const minMs = input.minMs ?? 60_000;
  const retryMs = input.retryMs ?? 120_000;
  const streak = Math.max(0, input.failureStreak ?? 0);
  const wait = input.failed > 0 || input.stale > 0 ? retryMs * Math.min(4, Math.max(1, 2 ** Math.min(streak, 2))) : minMs;
  const base = input.lastScanAt ?? 0;
  const nextAt = base === 0 ? 0 : base + wait;
  const need = input.selected > 0 && (input.expired > 0 || input.failed > 0 || input.stale > 0 || base === 0);
  if (input.stopped) return { run: false, nextAt, reason: 'Emergency STOP ALL active; no automatic scan.' };
  if (input.inFlight || input.reviewOpen) return { run: false, nextAt, reason: input.inFlight ? 'A scan or quote refresh is already running.' : 'An order review is open.' };
  if (!need) return { run: false, nextAt, reason: 'All readings are current; only the 5-second quote/health heartbeat runs.' };
  if (nextAt > input.now) return { run: false, nextAt, reason: 'Waiting for the scan backoff (' + Math.ceil((nextAt - input.now) / 1000) + ' s).' };
  return { run: true, nextAt: input.now + wait, reason: input.failed > 0 || input.stale > 0 ? 'Retrying after stale or failed instruments.' : 'New candle closed; refreshing expired readings.' };
}

/** Format age for compact terminal cells. */
export function ageText(ageMs: number | null): string {
  if (ageMs === null || !fin(ageMs)) return '—';
  const s = Math.max(0, Math.floor(ageMs / 1000));
  if (s < 5) return 'now';
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  return Math.floor(s / 3600) + 'h';
}
