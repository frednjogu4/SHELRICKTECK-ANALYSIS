/*
 * Sniper Entry DEMO desk — pure logic (no DOM, no network).
 *
 * It adds NO signal engine. The direction always comes from the house decision S1
 * (server/lib/analyzer.js runDeterministicAnalysis + localDecision, engine id
 * gold-card-technical-mtf-v1 — the same reading the Exness automation trades). The
 * timeframe analyses (D1/H4/H1/M15/M5/M1, from the shared analysis service) are evidence
 * and gates only: they can turn a BUY/SELL into WAIT, never create one.
 *
 * Every number shown or checked here comes from the broker reply (quotes/specs/account)
 * or the S1 reading; anything missing is null and blocks execution.
 */

import { HOUSE_ENGINE_ID, houseLabel } from '../command/engines.ts';
import type { GateFrame } from '../../server/lib/signalgates.js';
import { readMaStrategy, type MaStrategy } from '../../server/lib/mastrategy.js';

export const HOUSE_ENGINE = HOUSE_ENGINE_ID;
export const HOUSE_LABEL = houseLabel();

export const STATUSES = [
  'SCANNING', 'ANALYZING', 'SIGNAL DETECTED', 'WAITING FOR CONFIRMATION', 'VALIDATING ACCOUNT', 'VALIDATING MARGIN',
  'READY FOR DEMO EXECUTION', 'ORDER SUBMITTED', 'ORDER ACCEPTED', 'ORDER REJECTED', 'POSITION OPENED', 'EXECUTION FAILED'
] as const;
/* REAL manual orders (owner decision, 18 Dec) reuse the same stages; only the ready label names the mode. */
export type DeskStatus = (typeof STATUSES)[number] | 'READY FOR REAL EXECUTION' | 'IDLE' | 'NO SIGNAL' | 'BLOCKED';

/** Timeframes shown in the evidence grid. H3 is listed honestly: no real 3-hour series is served here. */
export const EVIDENCE_TFS = ['D1', 'H4', 'H3', 'H1', 'M30', 'M15', 'M5', 'M1'] as const;
/** H2 is a real provider series (7200 s). Only the scanner and the terminal use it; the desk table above is unchanged. */
export type EvidenceTf = (typeof EVIDENCE_TFS)[number] | 'H2';
export const SERVED_TFS: readonly EvidenceTf[] = ['D1', 'H4', 'H2', 'H1', 'M30', 'M15', 'M5', 'M1'];

/** Freshness of a signal: S1 is built on the last closed 5-minute candle. */
export const SIGNAL_FRESH_MS = 6 * 60_000;
export const QUOTE_FRESH_MS = 15_000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const pos = (v: unknown): number | null => { const n = fin(v); return n !== null && n > 0 ? n : null; };
const str = (v: unknown, max = 80): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/* ------------------------------------------------------------------ broker facts */
export interface BrokerSpec {
  readonly symbol: string;
  readonly requested: string;
  readonly bid: number | null;
  readonly ask: number | null;
  /** Epoch ms of the broker tick. */
  readonly tickAt: number | null;
  readonly digits: number | null;
  readonly point: number | null;
  readonly tickSize: number | null;
  readonly tickValue: number | null;
  readonly tickValueLoss: number | null;
  readonly contractSize: number | null;
  readonly volumeMin: number | null;
  readonly volumeMax: number | null;
  readonly volumeStep: number | null;
  readonly stopsLevel: number | null;
  readonly freezeLevel: number | null;
  /** MT5 SYMBOL_TRADE_MODE_*: 4 = FULL. */
  readonly tradeMode: number | null;
  readonly fillingMode: number | null;
  readonly category: string;
  readonly currencyProfit: string;
  readonly description: string;
  readonly source: string;
}

/** One quote row of the bridge `quotes` reply (bridge/mt5_bridge.py handle_quote). */
export function specFrom(raw: unknown): BrokerSpec | null {
  if (!isObj(raw)) return null;
  const symbol = str(raw.symbol, 32);
  if (!symbol) return null;
  const msc = pos(raw.time_msc), sec = pos(raw.time);
  const bid = pos(raw.bid), ask = pos(raw.ask);
  const pair = bid !== null && ask !== null && bid <= ask;
  return {
    symbol, requested: str(raw.requested_symbol, 32) || symbol,
    bid: pair ? bid : null, ask: pair ? ask : null, tickAt: msc ?? (sec !== null ? sec * 1000 : null),
    digits: fin(raw.digits), point: pos(raw.point), tickSize: pos(raw.tick_size), tickValue: pos(raw.tick_value),
    tickValueLoss: pos(raw.tick_value_loss), contractSize: pos(raw.contract_size),
    volumeMin: pos(raw.volume_min), volumeMax: pos(raw.volume_max), volumeStep: pos(raw.volume_step),
    stopsLevel: fin(raw.trade_stops_level), freezeLevel: fin(raw.trade_freeze_level),
    tradeMode: fin(raw.trade_mode), fillingMode: fin(raw.filling_mode), category: str(raw.category, 24),
    currencyProfit: str(raw.currency_profit, 8), description: str(raw.description, 80), source: str(raw.spec_source, 40) || 'MT5'
  };
}

export const TRADE_MODE_TEXT: Readonly<Record<number, string>> = { 0: 'DISABLED', 1: 'LONG ONLY', 2: 'SHORT ONLY', 3: 'CLOSE ONLY', 4: 'FULL' };

export type QuoteState = 'LIVE' | 'DELAYED' | 'STALE' | 'UNAVAILABLE';
export function quoteState(spec: BrokerSpec | null, now: number): QuoteState {
  if (!spec || spec.bid === null || spec.ask === null || spec.tickAt === null) return 'UNAVAILABLE';
  const age = now - spec.tickAt;
  return age < QUOTE_FRESH_MS ? 'LIVE' : age < 5 * 60_000 ? 'DELAYED' : 'STALE';
}

export function spreadPoints(spec: BrokerSpec | null): number | null {
  if (!spec || spec.bid === null || spec.ask === null || !spec.point) return null;
  return Math.round(((spec.ask - spec.bid) / spec.point) * 10) / 10;
}

/* ------------------------------------------------------------------ symbol search */
const canon = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Rank broker names for a query, supporting broker prefixes and suffixes (XAUUSDm, XAUUSD.r,
 * #US30, US30Cash). Only names the broker returned are ever listed — nothing is invented.
 */
export function matchBrokerSymbols(query: string, names: readonly string[], limit = 25): string[] {
  const q = canon(query);
  if (!q) return [];
  const scored: { n: string; s: number }[] = [];
  for (const n of names) {
    const c = canon(n);
    if (!c.includes(q)) continue;
    const s = c === q ? 0 : c.startsWith(q) ? 1 + (c.length - q.length) : 50 + c.indexOf(q) + (c.length - q.length);
    scored.push({ n, s });
  }
  scored.sort((a, b) => a.s - b.s || a.n.localeCompare(b.n));
  return [...new Set(scored.map(x => x.n))].slice(0, limit);
}

/* ------------------------------------------------------------------ signal */
export type Side = 'BUY' | 'SELL';
export type Decision = Side | 'WAIT';

export interface TfEvidence {
  readonly tf: EvidenceTf;
  readonly status: 'AVAILABLE' | 'STALE' | 'UNAVAILABLE' | 'NOT SERVED';
  readonly direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | null;
  readonly trend: string;
  readonly structure: string;
  readonly rsi: number | null;
  readonly macdHist: number | null;
  readonly atr: number | null;
  readonly ema20: number | null;
  readonly ema50: number | null;
  readonly ema200: number | null;
  readonly maStrategy?: MaStrategy | null;
  readonly bbUpper: number | null;
  readonly bbLower: number | null;
  readonly volatility: string;
  readonly support: number | null;
  readonly resistance: number | null;
  readonly detail: string;
  /* Added 21 Dec 2026 for the selected-timeframe decision (src/sniperdesk/decision.ts). Optional: older callers omit them. */
  readonly price?: number | null;
  readonly macdLine?: number | null;
  readonly macdSignal?: number | null;
  readonly bbMid?: number | null;
  readonly adx?: { readonly adx: number; readonly adxPrev: number | null; readonly plusDI: number; readonly minusDI: number } | null;
  readonly stoch?: { readonly k: number; readonly d: number; readonly kPrev: number; readonly dPrev: number } | null;
  readonly supports?: readonly number[];
  readonly resistances?: readonly number[];
  /** Closed candles with the indicator series per bar (oldest first; up to 120). */
  readonly chart?: readonly ChartBar[];
  /** Close time of the newest closed candle (ms) and the candle length (s). */
  readonly closedAt?: number | null;
  readonly granularity?: number | null;
  readonly candleCount?: number | null;
  /** The timeframe as the shared signal gates read it (src/signalanalyzermodel.js gateFrameOf). Null when absent: the gates then fail closed. */
  readonly gateFrame?: GateFrame | null;
  /** Volume Analysis Engine block (server/lib/volumeengine.js) as carried by the analysis. Null when the feed/analysis carries none. */
  readonly volume?: VolumeEvidence | null;
}

/** The volume evidence subset the desk scores and displays. Every field is copied from a verified analysis block; nothing is filled in. */
export interface VolumeEvidence {
  readonly available: boolean;
  readonly kind: string;
  readonly kindLabel: string;
  readonly source: string;
  readonly reason: string;
  readonly stale: boolean;
  readonly deltaPct20: number | null;
  readonly imbalanceBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | null;
  readonly imbalanceStrengthPct: number | null;
  readonly relativeVolume: number | null;
  readonly cvdSlope: string;
  readonly divergence: 'BULLISH' | 'BEARISH' | null;
  readonly absorption: string | null;
  readonly exhaustion: string | null;
  readonly poc: number | null;
  readonly vah: number | null;
  readonly val: number | null;
  readonly developingPoc: number | null;
  readonly hvnCount: number;
  readonly lvnCount: number;
  readonly nearestBullishFvg: number | null;
  readonly nearestBearishFvg: number | null;
  readonly bullishFvgUnfilled: number;
  readonly bearishFvgUnfilled: number;
  readonly notes: readonly string[];
}

export interface ChartBar {
  readonly t: number; readonly o: number; readonly h: number; readonly l: number; readonly c: number;
  readonly ema20: number | null; readonly ema50: number | null; readonly ema200: number | null;
  readonly bbUpper: number | null; readonly bbMid: number | null; readonly bbLower: number | null;
  readonly rsi: number | null; readonly macd: number | null; readonly macdSignal: number | null; readonly macdHist: number | null;
}
const chartBar = (b: unknown): ChartBar | null => {
  if (!isObj(b)) return null;
  const t = fin(b.t), o = fin(b.o), h = fin(b.h), l = fin(b.l), c = fin(b.c);
  if (t === null || o === null || h === null || l === null || c === null || !(h >= l)) return null;
  return { t, o, h, l, c, ema20: fin(b.ema20), ema50: fin(b.ema50), ema200: fin(b.ema200), bbUpper: fin(b.bbUpper), bbMid: fin(b.bbMid), bbLower: fin(b.bbLower),
    rsi: fin(b.rsi), macd: fin(b.macd), macdSignal: fin(b.macdSignal), macdHist: fin(b.macdHist) };
};

/** The Volume Analysis Engine block from an untrusted analysis object: numbers checked, nothing filled in. */
function volumeFrom(raw: unknown): VolumeEvidence | null {
  if (!isObj(raw)) return null;
  const imb = isObj(raw.imbalance) ? raw.imbalance : null;
  const prof = isObj(raw.profile) ? raw.profile : null;
  const fvg = isObj(raw.fvg) ? raw.fvg : null;
  const cur = isObj(raw.current) ? raw.current : null;
  const num2 = (v: unknown): number | null => fin(v);
  const cnt = (v: unknown): number => { const n = fin(v); return n !== null && n >= 0 ? Math.round(n) : 0; };
  const nb = isObj(fvg?.nearestBullish) ? fvg.nearestBullish : null;
  const ns = isObj(fvg?.nearestBearish) ? fvg.nearestBearish : null;
  const bias = imb?.imbalanceBias === 'BULLISH' || imb?.imbalanceBias === 'BEARISH' || imb?.imbalanceBias === 'NEUTRAL' ? imb.imbalanceBias : null;
  const div = imb?.divergence === 'BULLISH' || imb?.divergence === 'BEARISH' ? imb.divergence : null;
  return {
    available: raw.available === true,
    kind: str(raw.kind, 16) || 'unavailable',
    kindLabel: str(raw.kindLabel, 48) || 'Volume unavailable',
    source: str(raw.source, 80),
    reason: str(raw.reason, 240),
    stale: raw.stale === true,
    deltaPct20: num2(imb?.deltaPct20),
    imbalanceBias: bias,
    imbalanceStrengthPct: num2(imb?.imbalanceStrengthPct),
    relativeVolume: num2(cur?.relativeVolume) ?? num2(imb?.relativeVolume),
    cvdSlope: str(imb?.cvdSlope, 12),
    divergence: div,
    absorption: str(imb?.absorption, 24) || null,
    exhaustion: str(imb?.exhaustion, 24) || null,
    poc: num2(prof?.poc),
    vah: num2(prof?.vah),
    val: num2(prof?.val),
    developingPoc: num2(raw.developingPoc),
    hvnCount: Array.isArray(prof?.hvn) ? prof.hvn.length : 0,
    lvnCount: Array.isArray(prof?.lvn) ? prof.lvn.length : 0,
    nearestBullishFvg: num2(nb?.midpoint),
    nearestBearishFvg: num2(ns?.midpoint),
    bullishFvgUnfilled: cnt(fvg?.unfilledBullish),
    bearishFvgUnfilled: cnt(fvg?.unfilledBearish),
    notes: Array.isArray(raw.notes) ? raw.notes.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 240)).slice(0, 6) : [],
  };
}

/** A gate frame from an untrusted analysis object: numbers checked, nothing filled in. */
function gateFrameFrom(raw: unknown, stale: boolean): GateFrame | null {
  if (!isObj(raw) || typeof raw.key !== 'string' || typeof raw.direction !== 'string') return null;
  const ind = isObj(raw.indicators) ? raw.indicators : null;
  const fib = ind && isObj(ind.fib) ? ind.fib : null;
  return {
    key: str(raw.key, 8), available: raw.available === true, stale: stale || raw.stale === true, direction: str(raw.direction, 8),
    score: fin(raw.score), close: pos(raw.close),
    indicators: ind ? { fib: fib ? {
      swingHigh: pos(fib.swingHigh), swingLow: pos(fib.swingLow), structure: typeof fib.structure === 'string' ? str(fib.structure, 24) : null,
      /* The last pullback, so the desk's stop rule matches the server's (option 3, 28 Dec 2026). */
      lastPivotLow: pos(fib.lastPivotLow), lastPivotHigh: pos(fib.lastPivotHigh)
    } : null,
      atr: pos(ind.atr), ema200: pos(ind.ema200) } : null
  };
}

/** Normalise one shared timeframe analysis (src/scanner/types.ts TfAnalysis shape) into evidence. */
export function evidenceFrom(tf: EvidenceTf, raw: unknown): TfEvidence {
  const blank = (status: TfEvidence['status'], detail: string): TfEvidence => ({ tf, status, direction: null, trend: '', structure: '', rsi: null, macdHist: null, atr: null,
    ema20: null, ema50: null, ema200: null, maStrategy: null, bbUpper: null, bbLower: null, volatility: '', support: null, resistance: null, detail, volume: null });
  if (!SERVED_TFS.includes(tf)) return blank('NOT SERVED', 'No real 3-hour candles are served by this feed; H3 is never synthesised.');
  if (!isObj(raw)) return blank('UNAVAILABLE', 'No analysis.');
  const status = raw.status === 'AVAILABLE' || raw.status === 'STALE' ? raw.status : 'UNAVAILABLE';
  const ind = isObj(raw.indicators) ? raw.indicators : {};
  const strategy = readMaStrategy(raw.maStrategy) ?? readMaStrategy(ind.maStrategy);
  if (status === 'UNAVAILABLE') return { ...blank('UNAVAILABLE', str(raw.detail ?? raw.reason, 160) || 'Analysis unavailable.'), maStrategy: strategy };
  const d = raw.direction === 'BULLISH' || raw.direction === 'BEARISH' || raw.direction === 'NEUTRAL' ? raw.direction : null;
  const macd = isObj(raw.macd) ? raw.macd : {}, bb = isObj(raw.bb) ? raw.bb : {}, vol = isObj(raw.volatility) ? raw.volatility : {};
  const sup = Array.isArray(raw.support) ? fin(raw.support[0]) : null, res = Array.isArray(raw.resistance) ? fin(raw.resistance[0]) : null;
  const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(fin).filter((x): x is number => x !== null && x > 0) : []);
  const adx = isObj(raw.adx) && fin(raw.adx.adx) !== null && fin(raw.adx.plusDI) !== null && fin(raw.adx.minusDI) !== null
    ? { adx: fin(raw.adx.adx) as number, adxPrev: fin(raw.adx.adxPrev), plusDI: fin(raw.adx.plusDI) as number, minusDI: fin(raw.adx.minusDI) as number } : null;
  const stoch = isObj(raw.stoch) && [raw.stoch.k, raw.stoch.d, raw.stoch.kPrev, raw.stoch.dPrev].every(v => fin(v) !== null)
    ? { k: fin(raw.stoch.k) as number, d: fin(raw.stoch.d) as number, kPrev: fin(raw.stoch.kPrev) as number, dPrev: fin(raw.stoch.dPrev) as number } : null;
  const chart = Array.isArray(raw.chart) ? raw.chart.map(chartBar).filter((b): b is ChartBar => b !== null) : [];
  const gran = pos(raw.granularity);
  return { tf, status, direction: d, trend: str(raw.trend, 24), structure: str(raw.structure, 40), rsi: fin(raw.rsi), macdHist: fin(macd.histogram), atr: fin(raw.atr),
    ema20: fin(raw.ema20), ema50: fin(raw.ema50), ema200: fin(raw.ema200), maStrategy: strategy, bbUpper: fin(bb.upper), bbLower: fin(bb.lower), volatility: str(vol.label, 16),
    support: sup, resistance: res, detail: str(raw.detail, 160),
    price: pos(raw.price), macdLine: fin(macd.line), macdSignal: fin(macd.signal), bbMid: fin(bb.mid), adx, stoch,
    supports: nums(raw.support), resistances: nums(raw.resistance), chart,
    closedAt: pos(raw.analysedAt), granularity: gran, candleCount: pos(raw.candleCount), gateFrame: gateFrameFrom(raw.gateFrame, status === 'STALE'), volume: volumeFrom(raw.volume) };
}

export interface HouseReading {
  readonly engine: string;
  readonly signal: Decision;
  readonly confidence: number | null;
  readonly entry: number | null;
  readonly sl: number | null;
  readonly tp1: number | null;
  readonly tp2: number | null;
  readonly votes: string;
  readonly reason: string;
  readonly at: number | null;
  readonly error: string;
}

/** The S1 scan row (state.mktScan / exnessSignalFor) → a labelled house reading. */
export function houseReadingFrom(raw: unknown, receivedAt: number): HouseReading {
  if (!isObj(raw)) return { engine: HOUSE_ENGINE, signal: 'WAIT', confidence: null, entry: null, sl: null, tp1: null, tp2: null, votes: '', reason: 'No reading yet.', at: null, error: 'NO_READING' };
  const error = str(raw.error, 40);
  const sig = raw.signal === 'BUY' || raw.signal === 'SELL' ? raw.signal : 'WAIT';
  const at = pos(raw.analysed_at_ms) ?? pos(raw.at) ?? (pos(raw.candle_close) !== null ? (pos(raw.candle_close) as number) * 1000 : null) ?? receivedAt;
  return { engine: str(raw.engine, 60) || HOUSE_ENGINE, signal: error ? 'WAIT' : sig, confidence: fin(raw.confidence), entry: pos(raw.entry), sl: pos(raw.stop_loss), tp1: pos(raw.tp1), tp2: pos(raw.tp2),
    votes: str(raw.votes, 160), reason: error ? (str(raw.detail, 200) || error) : str(raw.wait_detail ?? raw.wait_reason ?? raw.reason ?? raw.detail, 200), at, error };
}

/**
 * MEGA PRO trend-engine reading for the selected timeframe (server/lib/trendcore.js,
 * ma-crossover-trend-v1). Computed from CLOSED candles only; shown as evidence,
 * never scored into the desk direction (the four models already read the same
 * closes — scoring it would double-count them, the same rule as the house S1).
 */
export interface TrendRead {
  readonly state: 'BUY' | 'SELL' | 'HOLD' | 'WAITING_FOR_CONFIRMATION';
  readonly strength: number | null;
  readonly fastEma: number | null;
  readonly slowEma: number | null;
  readonly crossoverKind: 'UP' | 'DOWN' | null;
  readonly crossoverAgeBars: number | null;
  readonly code: string;
  readonly plan: { readonly entry: number; readonly stopLoss: number; readonly tp1: number; readonly tp2: number; readonly rr: number } | null;
  readonly mtfAgreeing: readonly string[];
  readonly mtfOpposing: readonly string[];
  readonly note: string;
}

export interface DeskSignal {
  readonly symbol: string;
  readonly brokerSymbol: string;
  readonly engine: string;
  readonly engineLabel: string;
  readonly direction: Decision;
  /** The raw house signal before the HTF gate (for transparency). */
  readonly houseSignal: Decision;
  readonly entryLow: number | null;
  readonly entryHigh: number | null;
  readonly entry: number | null;
  readonly sl: number | null;
  readonly tp: number | null;
  readonly rr: number | null;
  readonly confidence: number | null;
  readonly evidence: readonly TfEvidence[];
  readonly reasons: readonly string[];
  readonly invalidation: string;
  readonly at: number | null;
  readonly ageMs: number | null;
  readonly fresh: boolean;
  /** Essential data for the analysed timeframe is present (missing higher-timeframe context never makes it false). */
  readonly complete: boolean;
  /* Selected-timeframe decision fields (src/sniperdesk/decision.ts, 21 Dec 2026). Absent on house-only signals. */
  readonly tf?: string;
  readonly expiresAt?: number | null;
  readonly dataQuality?: 'FULL' | 'PARTIAL' | 'INSUFFICIENT' | 'STALE';
  readonly score?: number;
  readonly models?: readonly ModelLine[];
  readonly supporting?: readonly string[];
  readonly conflicting?: readonly string[];
  readonly limitations?: readonly string[];
  readonly context?: readonly { readonly tf: string; readonly role: string; readonly status: string; readonly vote: string; readonly agrees: boolean | null; readonly detail: string }[];
  readonly structureText?: string | null;
  readonly entrySource?: 'BROKER_QUOTE' | 'MARKET_QUOTE' | 'LAST_CLOSE' | null;
  readonly minRR?: number;
  /* MEGA PRO MA-crossover trend reading on the selected timeframe (decision.ts). Absent on house-only signals. */
  readonly trend?: TrendRead | null;
  /** Separate targets for the trade setup panel (tp is the one traded). Absent on older readings. */
  readonly tp1?: number | null;
  readonly tp2?: number | null;
}

/** One indicator model's result (decision.ts). Confidence-style strengths are model scores, not probabilities. */
export interface ModelLine {
  readonly id: 'EMA_RSI' | 'MACD_RSI' | 'ADX_STOCH' | 'BB_RSI';
  readonly name: string;
  readonly vote: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  /** 0..1 */
  readonly strength: number;
  readonly available: boolean;
  readonly detail: string;
  readonly divergence?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  readonly squeeze?: boolean;
}

/**
 * Build the desk signal: S1 decides; the D1/H4 trend is a gate (M1 never overrides it); a
 * WAIT, an error, missing levels or a stale reading always gives WAIT. Never forces a signal.
 */
export function buildSignal(input: { symbol: string; brokerSymbol: string; reading: HouseReading; evidence: readonly TfEvidence[]; now: number; digits?: number | null }): DeskSignal {
  const { reading: r, evidence, now } = input;
  const reasons: string[] = [];
  const ageMs = r.at !== null ? Math.max(0, now - r.at) : null;
  const fresh = ageMs !== null && ageMs <= SIGNAL_FRESH_MS;
  let dir: Decision = r.signal;
  if (r.error) reasons.push('House engine: ' + r.reason);
  else if (r.signal === 'WAIT') reasons.push('House engine says WAIT' + (r.reason ? ': ' + r.reason : '.'));
  if (dir !== 'WAIT' && r.engine !== HOUSE_ENGINE) { reasons.push('Reading is not from the house engine (' + r.engine + ').'); dir = 'WAIT'; }
  const levels = r.entry !== null && r.sl !== null && r.tp1 !== null;
  if (dir !== 'WAIT' && !levels) { reasons.push('The reading has no complete entry / stop / target.'); dir = 'WAIT'; }
  if (dir !== 'WAIT' && levels) {
    const ok = dir === 'BUY' ? (r.sl as number) < (r.entry as number) && (r.tp1 as number) > (r.entry as number) : (r.sl as number) > (r.entry as number) && (r.tp1 as number) < (r.entry as number);
    if (!ok) { reasons.push('Stop / target are on the wrong side of the entry.'); dir = 'WAIT'; }
  }
  if (dir !== 'WAIT' && !fresh) { reasons.push('The reading is ' + (ageMs === null ? 'of unknown age' : Math.round(ageMs / 60000) + ' min old') + '; a fresh closed-candle reading is required.'); dir = 'WAIT'; }
  // HTF gate: D1 and H4 both against the direction → WAIT. Unavailable HTF data → incomplete.
  const d1 = evidence.find(e => e.tf === 'D1'), h4 = evidence.find(e => e.tf === 'H4');
  const htfKnown = [d1, h4].filter(e => e && e.status === 'AVAILABLE' && ['UPTREND', 'DOWNTREND', 'CONSOLIDATION'].includes(e.trend)) as TfEvidence[];
  const against = dir === 'BUY' ? 'DOWNTREND' : 'UPTREND';
  if (dir !== 'WAIT' && htfKnown.length === 2 && htfKnown.every(e => e.trend === against)) {
    reasons.push('D1 and H4 are both in a ' + against.toLowerCase() + '; a lower timeframe never overrides the higher-timeframe structure.');
    dir = 'WAIT';
  }
  /* Owner correction (21 Dec 2026): D1/H4 are context, not a mandatory data dependency. Missing higher-timeframe data is
   * stated as a limitation and never by itself turns a signal into WAIT; only both higher timeframes AGAINST it do (above). */
  if (dir !== 'WAIT' && htfKnown.length === 0) reasons.push('Limitation: D1/H4 context is unavailable right now; the signal stands on its own timeframes.');
  const complete = true;
  const entry = r.entry, sl = r.sl, tp = r.tp2 ?? r.tp1;
  const rr = entry !== null && sl !== null && tp !== null && Math.abs(entry - sl) > 0 ? Math.round((Math.abs(tp - entry) / Math.abs(entry - sl)) * 100) / 100 : null;
  const atr = evidence.find(e => e.tf === 'M5')?.atr ?? null;
  const band = entry !== null && atr !== null ? atr * 0.25 : null;
  const dig = input.digits ?? null;
  const fmt = (v: number | null) => (v === null ? '—' : dig !== null ? v.toFixed(Math.max(0, Math.min(8, dig))) : String(v));
  return {
    symbol: input.symbol, brokerSymbol: input.brokerSymbol, engine: r.engine, engineLabel: HOUSE_LABEL, direction: dir, houseSignal: r.signal,
    entryLow: dir !== 'WAIT' && entry !== null && band !== null ? entry - band : null, entryHigh: dir !== 'WAIT' && entry !== null && band !== null ? entry + band : null,
    entry: dir !== 'WAIT' ? entry : null, sl: dir !== 'WAIT' ? sl : null, tp: dir !== 'WAIT' ? tp : null, rr: dir !== 'WAIT' ? rr : null,
    tp1: dir !== 'WAIT' ? r.tp1 : null, tp2: dir !== 'WAIT' ? r.tp2 : null,
    confidence: r.confidence, evidence, reasons,
    invalidation: dir === 'BUY' ? 'A trade through ' + fmt(sl) + ' (stop) invalidates the BUY; a new house WAIT/SELL withdraws it.'
      : dir === 'SELL' ? 'A trade through ' + fmt(sl) + ' (stop) invalidates the SELL; a new house WAIT/BUY withdraws it.' : 'No directional signal.',
    at: r.at, ageMs, fresh, complete
  };
}

/* ------------------------------------------------------------------ account + pre-order checks */
export interface DeskAccount {
  readonly environment: 'demo' | 'real' | null;
  readonly currency: string | null;
  readonly server: string | null;
  readonly accountMasked: string | null;
  readonly balance: number | null;
  readonly equity: number | null;
  readonly freeMargin: number | null;
  readonly margin: number | null;
  readonly openPositions: number | null;
  readonly emergencyStopped: boolean;
  readonly at: number | null;
}

export interface DeskLimits {
  /** % of equity at the stop (owner-set risk per trade, bridge/ownerlimits.py; ≤ 5). */
  readonly riskPct: number;
  readonly maxSpreadPoints: number | null;
  readonly maxPositions: number;
}

export interface Check { readonly id: string; readonly label: string; readonly ok: boolean | null; readonly detail: string }

export interface PreOrder {
  readonly ok: boolean;
  readonly code: string;
  readonly message: string;
  readonly checks: readonly Check[];
  readonly lots: number | null;
  readonly riskAmount: number | null;
  readonly lossPerLot: number | null;
  /** Spread + commission per 1.00 lot used in sizing (phase 2); commission is 0 here when it is unknown (see costNote). */
  readonly costPerLot?: number | null;
  readonly costNote?: string;
}

/** Round a volume DOWN to the broker step (never up — extra free margin never upsizes). */
export function floorToStep(v: number, step: number): number {
  const n = Math.floor(v / step + 1e-9) * step;
  const dec = Math.max(0, Math.min(8, Math.ceil(-Math.log10(step) - 1e-9)));
  return Number(n.toFixed(dec));
}

/**
 * Local pre-order validation of a desk signal against the broker facts. The bridge preview and
 * submit re-check everything again (margin via order_calc_margin, protection, freshness); this
 * step only decides whether asking for a preview is allowed and shows the exact reason if not.
 */
export function preOrderChecks(input: { signal: DeskSignal; account: DeskAccount | null; spec: BrokerSpec | null; limits: DeskLimits; now: number; localApp: boolean; hosted: boolean; feePerLot?: number | null }): PreOrder {
  const { signal: s, account: a, spec: sp, limits, now } = input;
  const checks: Check[] = [];
  const add = (id: string, label: string, ok: boolean | null, detail: string) => { checks.push({ id, label, ok, detail }); };
  add('local', 'PC-local app', input.localApp && !input.hosted, input.localApp && !input.hosted ? 'Local bridge session' : 'Execution is available only in the PC-local app.');
  add('account', 'Broker account verified', a !== null && a.environment !== null, a ? (a.environment ?? 'UNKNOWN').toUpperCase() + ' · ' + (a.accountMasked ?? '—') + ' · ' + (a.server ?? '—') : 'No verified MT5 account.');
  // Owner decision 18 Dec: manual REAL orders are allowed from the desk, each with its own confirmation. Automatic execution stays DEMO only.
  add('mode', 'Account mode verified', a?.environment === 'demo' || a?.environment === 'real', a?.environment === 'real' ? 'REAL — real money; manual orders only, each needs its own confirmation' : a?.environment === 'demo' ? 'DEMO' : 'Mode unverified.');
  add('estop', 'Emergency stop clear', a ? !a.emergencyStopped : null, a?.emergencyStopped ? 'Emergency stop is latched.' : 'Clear');
  add('signal', 'Directional signal', s.direction !== 'WAIT', s.direction !== 'WAIT' ? s.direction + ' from ' + s.engine : (s.reasons[0] ?? 'WAIT'));
  add('fresh', 'Signal fresh', s.fresh, s.ageMs === null ? 'Unknown age' : Math.round(s.ageMs / 1000) + ' s old' + (typeof s.expiresAt === 'number' ? (s.fresh ? ' · valid until the next ' + (s.tf ?? '') + ' close' : ' · expired: the next ' + (s.tf ?? '') + ' candle has closed') : ' (limit ' + SIGNAL_FRESH_MS / 60000 + ' min)'));
  add('complete', 'Essential data present', s.complete, s.complete ? 'Selected-timeframe data present' + (s.limitations && s.limitations.length ? ' · ' + s.limitations.length + ' limitation(s) listed' : '') : 'Essential data for the selected timeframe is missing.');
  const tradable = sp?.tradeMode === 4 || (sp?.tradeMode === 1 && s.direction === 'BUY') || (sp?.tradeMode === 2 && s.direction === 'SELL');
  add('instrument', 'Instrument tradable', sp ? tradable : null, sp ? 'Trade mode ' + (sp.tradeMode === null ? 'unknown' : TRADE_MODE_TEXT[sp.tradeMode] ?? String(sp.tradeMode)) : 'No broker specification.');
  const qs = quoteState(sp, now);
  add('quote', 'Quote fresh', qs === 'LIVE', qs === 'LIVE' ? 'Tick ' + Math.round((now - (sp?.tickAt ?? now)) / 1000) + ' s old' : qs === 'UNAVAILABLE' ? 'No broker quote.' : 'Quote is ' + qs + '; the market may be closed.');
  add('market', 'Market open', qs === 'UNAVAILABLE' ? null : qs !== 'STALE', qs === 'STALE' ? 'No tick for over 5 minutes: treated as closed.' : qs === 'UNAVAILABLE' ? 'Unknown' : 'Ticking (MT5 does not expose session hours to the bridge; inferred from tick age).');
  const spr = spreadPoints(sp);
  add('spread', 'Spread within limit', spr === null ? null : limits.maxSpreadPoints === null ? true : spr <= limits.maxSpreadPoints, spr === null ? 'Unknown' : spr + ' points' + (limits.maxSpreadPoints === null ? ' (no desk limit; the bridge applies its own spread/stop ratio)' : ' (limit ' + limits.maxSpreadPoints + ')'));
  // Protection valid against the live market and the broker stop distance.
  let protOk: boolean | null = null, protDetail = 'Needs a signal and a quote.';
  if (s.direction !== 'WAIT' && s.sl !== null && s.tp !== null && sp && sp.bid !== null && sp.ask !== null && sp.point) {
    const px = s.direction === 'BUY' ? sp.ask : sp.bid, dir = s.direction === 'BUY' ? 1 : -1;
    const minDist = Math.max(sp.point, (sp.stopsLevel ?? 0) * sp.point) + (sp.ask - sp.bid);
    const sideOk = (px - s.sl) * dir > 0 && (s.tp - px) * dir > 0;
    protOk = sideOk && Math.min(Math.abs(px - s.sl), Math.abs(s.tp - px)) >= minDist;
    protDetail = !sideOk ? 'Stop or target is already on the wrong side of the market.' : protOk ? 'SL/TP outside the broker stop distance' : 'SL/TP inside the broker minimum stop distance.';
  }
  add('protection', 'SL/TP valid', protOk, protDetail);
  // Sizing: risk-based, floored to the step; refuses below the broker minimum.
  let lots: number | null = null, risk: number | null = null, lossPerLot: number | null = null, volOk: boolean | null = null, volDetail = 'Needs equity, stop and tick value.';
  let costPerLot: number | null = null, costNote = '';
  const tv = sp?.tickValueLoss ?? sp?.tickValue ?? null;
  if (s.direction !== 'WAIT' && s.sl !== null && a?.equity && sp && tv && sp.tickSize && sp.volumeMin && sp.volumeMax && sp.volumeStep && sp.bid !== null && sp.ask !== null) {
    const px = s.direction === 'BUY' ? sp.ask : sp.bid;
    lossPerLot = (Math.abs(px - s.sl) / sp.tickSize) * tv;
    risk = (a.equity * Math.min(limits.riskPct, 5)) / 100; // owner-set limit (≤ 5 %), already resolved by the desk
    /* Phase 2 (26 Dec 2026): the planned loss includes costs, as in the bridge (planned loss = loss to the stop
       + spread + commission), so the maximum loss including costs stays inside the risk cap. */
    const fee = typeof input.feePerLot === 'number' && Number.isFinite(input.feePerLot) && input.feePerLot >= 0 ? input.feePerLot : null;
    costPerLot = Math.round((Math.round(((sp.ask - sp.bid) / sp.tickSize) * 1e6) / 1e6 * tv + (fee ?? 0)) * 1e8) / 1e8; // ticks rounded: float noise only
    costNote = fee === null ? 'spread included; commission unknown (set the trading cost), so it is not included' : 'spread + commission included';
    const perLot = lossPerLot + costPerLot;
    const raw = perLot > 0 ? Math.min(risk / perLot, sp.volumeMax) : 0;
    const v = floorToStep(raw, sp.volumeStep);
    if (v < sp.volumeMin - 1e-12) { volOk = false; volDetail = 'Risk ' + risk.toFixed(2) + ' (incl. costs) allows ' + raw.toFixed(4) + ' lots, below the broker minimum ' + sp.volumeMin + '. Not rounded up.'; }
    else { lots = v; volOk = true; volDetail = v + ' lots (min ' + sp.volumeMin + ' · max ' + sp.volumeMax + ' · step ' + sp.volumeStep + ') · ' + costNote; }
  }
  add('volume', 'Volume valid', volOk, volDetail);
  add('margin', 'Free margin', a?.freeMargin === null || a?.freeMargin === undefined ? null : a.freeMargin > 0, a?.freeMargin === null || a?.freeMargin === undefined ? 'Unknown' : a.freeMargin.toFixed(2) + ' ' + (a.currency ?? '') + ' free · required margin is computed by the broker preview (order_calc_margin)');
  add('positions', 'Position limit', a?.openPositions === null || a?.openPositions === undefined ? null : a.openPositions < limits.maxPositions, a?.openPositions === null || a?.openPositions === undefined ? 'Unknown' : a.openPositions + ' open · limit ' + limits.maxPositions);
  const CODES: Readonly<Record<string, string>> = { local: 'LOCAL_APP_REQUIRED', account: 'ACCOUNT_UNVERIFIED', mode: 'ACCOUNT_MODE_UNVERIFIED', estop: 'EMERGENCY_STOP', signal: 'SIGNAL_WAIT', fresh: 'SIGNAL_STALE',
    complete: 'ANALYSIS_INCOMPLETE', instrument: 'INSTRUMENT_NOT_TRADABLE', quote: 'QUOTE_STALE', market: 'MARKET_CLOSED', spread: 'SPREAD_ABOVE_LIMIT', protection: 'SLTP_INVALID', volume: 'VOLUME_INVALID',
    margin: 'MARGIN_INSUFFICIENT', positions: 'POSITION_LIMIT' };
  const bad = checks.find(c => c.ok !== true);
  return { ok: !bad, code: bad ? CODES[bad.id] ?? 'CHECK_FAILED' : 'READY', message: bad ? bad.label + ': ' + bad.detail : 'All local checks passed. The broker preview re-checks margin and protection.', checks, lots, riskAmount: risk, lossPerLot, costPerLot, costNote };
}

/** After the broker preview: margin must fit inside FREE margin (never balance). */
export function marginCheck(previewMargin: unknown, freeMargin: number | null): Check {
  const m = fin(previewMargin);
  if (m === null || m < 0) return { id: 'margin_broker', label: 'Required margin (broker)', ok: false, detail: 'The broker preview did not return a margin figure.' };
  if (freeMargin === null) return { id: 'margin_broker', label: 'Required margin (broker)', ok: false, detail: 'Free margin unknown.' };
  return { id: 'margin_broker', label: 'Required margin (broker)', ok: m <= freeMargin, detail: m.toFixed(2) + ' required · ' + freeMargin.toFixed(2) + ' free' + (m <= freeMargin ? '' : ' — insufficient free margin') };
}

/* ------------------------------------------------------------------ ranking (auto discovery) */
export interface ScanRow { readonly symbol: string; readonly brokerSymbol: string; readonly signal: DeskSignal | null; readonly spec: BrokerSpec | null; readonly note: string }

/** Rank: tradable + fresh quote first, then directional fresh signals by confidence, then tight spread/stop. */
export function rankRows(rows: readonly ScanRow[], now: number): ScanRow[] {
  const score = (r: ScanRow): number => {
    let s = 0;
    if (r.spec?.tradeMode === 4) s += 1000;
    if (quoteState(r.spec, now) === 'LIVE') s += 500;
    if (r.signal && r.signal.direction !== 'WAIT') s += 300 + (r.signal.confidence ?? 0);
    const spr = spreadPoints(r.spec);
    if (r.signal?.entry && r.signal.sl && spr !== null && r.spec?.point) {
      const stopPts = Math.abs(r.signal.entry - r.signal.sl) / r.spec.point;
      if (stopPts > 0) s -= Math.min(100, (spr / stopPts) * 100);
    }
    return s;
  };
  return [...rows].sort((a, b) => score(b) - score(a) || a.symbol.localeCompare(b.symbol));
}

/* ------------------------------------------------------------------ automation journal → statuses */
export interface TimelineRow { readonly at: number; readonly status: DeskStatus; readonly symbol: string; readonly detail: string; readonly environment: string }

/** Map bridge/autotrader.py journal events to the desk status vocabulary. Never reports a fill the broker did not acknowledge. */
export function timelineFromEvents(events: unknown): TimelineRow[] {
  if (!Array.isArray(events)) return [];
  const out: TimelineRow[] = [];
  for (const e of events) {
    if (!isObj(e)) continue;
    const at = (fin(e.at) ?? 0) * 1000, sym = str(e.symbol, 24), env = str(e.environment, 8);
    const ev = str(e.event, 30);
    const row = (status: DeskStatus, detail: string) => out.push({ at, status, symbol: sym, detail, environment: env });
    if (ev === 'SCAN') row('SCANNING', 'Scanned ' + (fin(e.markets) ?? '?') + ' markets' + (str(e.chosen, 24) ? ' · candidate ' + str(e.chosen, 24) : ''));
    else if (ev === 'SKIPPED') row(['SIGNAL_WAIT', 'NO_SIGNAL'].includes(str(e.code, 40)) ? 'NO SIGNAL' : str(e.code, 40) === 'MARGIN' ? 'BLOCKED' : 'BLOCKED', 'Not sent: ' + str(e.code, 40) + (str(e.side, 4) ? ' (' + str(e.side, 4) + ')' : ''));
    else if (ev === 'ORDER_SENDING') row('ORDER SUBMITTED', str(e.side, 4) + ' ' + (fin(e.lots) ?? '?') + ' lots · SL ' + (fin(e.sl) ?? '?') + ' · TP ' + (fin(e.tp) ?? '?') + ' · risk ' + (fin(e.risk_pct) ?? '?') + '%');
    else if (ev === 'ORDER_FILLED') {
      row('ORDER ACCEPTED', 'Broker retcode ' + String(e.retcode ?? '?') + ' · deal ' + String(e.deal ?? '—'));
      if (e.evidence === 'POSITION_VERIFIED') row('POSITION OPENED', 'Position #' + String(e.position ?? '?') + ' found in the MT5 book @ ' + String(e.fill_price ?? '?'));
    } else if (ev === 'ORDER_REJECTED') row('ORDER REJECTED', 'Broker retcode ' + String(e.retcode ?? '?') + (str(e.broker_comment, 80) ? ' · ' + str(e.broker_comment, 80) : ''));
    else if (ev === 'ORDER_UNKNOWN') row('EXECUTION FAILED', 'Outcome unknown (retcode ' + String(e.retcode ?? 'none') + '); never retried. Check MT5.');
    else if (ev === 'RECONCILED') row(e.outcome === 'OPEN' ? 'POSITION OPENED' : e.outcome === 'NOT_FILLED' ? 'EXECUTION FAILED' : 'IDLE', 'Reconciled from MT5: ' + str(e.outcome, 24).replace(/_/g, ' ').toLowerCase());
    else if (ev === 'CLOSED' || ev === 'FLIP_CLOSED') row('IDLE', 'Position closed' + (fin(e.net_usd) !== null ? ' · net ' + fin(e.net_usd) + ' (MT5 deals)' : fin(e.profit) !== null ? ' · P/L ' + fin(e.profit) : ' · net unverified'));
    else if (ev === 'LOSS_STREAK_HALT') row('BLOCKED', (fin(e.losses) ?? '?') + ' consecutive losses · no new automatic entries until 00:00 UTC');
    else if (ev) row('IDLE', ev.replace(/_/g, ' ').toLowerCase());
  }
  return out;
}

/** Status of the automatic DEMO loop from its snapshot (bridge/autotrader.py snapshot()). */
export function autoStatus(snap: unknown): { status: DeskStatus; detail: string } {
  if (!isObj(snap) || !isObj(snap.automation)) return { status: 'IDLE', detail: 'Automation state unverified.' };
  const a = snap.automation;
  const st = str(a.state, 20);
  if (!a.on) return { status: 'IDLE', detail: str(a.reason, 200) || 'Automatic DEMO execution is OFF.' };
  if (st === 'PAUSED') return { status: 'IDLE', detail: str(a.reason, 200) };
  if (st === 'BLOCKED' || st === 'HALTED_DAILY' || st === 'HALTED_LOSS_STREAK') return { status: 'BLOCKED', detail: str(a.reason, 200) };
  if (isObj(a.unresolved_order)) return { status: 'ORDER SUBMITTED', detail: 'Waiting for / reconciling the broker outcome.' };
  const open: Record<string, unknown>[] = Array.isArray(a.open_trades) ? a.open_trades.filter(isObj) : isObj(a.open_trade) ? [a.open_trade] : [];
  const cap = typeof a.limits === 'object' && a.limits !== null && Number.isInteger((a.limits as Record<string, unknown>).max_positions_account_wide) ? (a.limits as Record<string, unknown>).max_positions_account_wide as number : 1;
  const one = (t: Record<string, unknown>) => str(t.side, 4) + ' ' + str(t.symbol, 24) + ' · ' + String(t.lots ?? '?') + ' lots';
  if (open.length === 1 && cap <= 1) return { status: 'POSITION OPENED', detail: one(open[0] as Record<string, unknown>) };
  if (open.length) return { status: 'POSITION OPENED', detail: open.length + ' of ' + cap + ' positions open: ' + open.slice(0, 4).map(one).join(' | ') + (open.length < cap ? ' · scanning for more on each closed 5-minute candle' : '') };
  return { status: 'SCANNING', detail: str(a.reason, 200) || 'Scanning on each closed 5-minute candle.' };
}

/** Manual flow stage of the shared execution store (src/manual) → desk status. */
export function manualStatus(stage: string | null, message: string): DeskStatus {
  switch (stage) {
    case 'previewing': return 'VALIDATING MARGIN';
    case 'review': return 'WAITING FOR CONFIRMATION';
    case 'submitting': return 'ORDER SUBMITTED';
    case 'acknowledged': return 'ORDER ACCEPTED';
    case 'confirmed': return 'POSITION OPENED';
    case 'failed': return /reject|refus|insufficient|invalid|not enough|retcode/i.test(message) ? 'ORDER REJECTED' : 'EXECUTION FAILED';
    default: return 'IDLE';
  }
}
