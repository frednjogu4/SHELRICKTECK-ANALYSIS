/* Market Intelligence workspace: source-backed, read-only projections. No network, account or order access. */
import { WATCHLIST_SPEC } from '../command/universe.ts';
import { readHistory as readIntelHistory } from '../intel/history.ts';
import { readMaStrategy, type MaStrategy } from '../../server/lib/mastrategy.js';

export const MARKETS = WATCHLIST_SPEC;
export const TIMEFRAMES = Object.freeze({ M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, D1: 86400 });
export type Timeframe = keyof typeof TIMEFRAMES;
export type Source = 'scanner' | 'sniper' | 'service' | 'signals' | 'proscalper' | 'intelligence' | 'alerts' | 'state';
export type Direction = 'BUY' | 'SELL' | 'WAIT' | 'NEUTRAL';
export type Validation = 'VALID' | 'INVALID' | 'UNVERIFIED';
export type Freshness = 'FRESH' | 'STALE' | 'UNVERIFIED';
export type Outcome = 'REACHED' | 'NOT_REACHED' | 'OPEN' | 'UNKNOWN' | 'INVALIDATED';

export const SOURCE_LABEL: Readonly<Record<Source, string>> = {
  scanner: 'Market Scanner', sniper: 'Sniper Entry scanner', service: 'Sniper signal service', signals: 'Signal Analyzer',
  proscalper: 'Pro Scalper', intelligence: 'Market Intelligence', alerts: 'Sniper Alerts', state: 'Market Overview'
};
export interface AnalysisRecord {
  readonly key: string;
  readonly id: string;
  readonly source: Source;
  readonly market: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly rawTimeframe: string;
  readonly at: number | null;
  readonly atKind: string;
  readonly dataAt: number | null;
  readonly expiresAt: number | null;
  readonly direction: Direction;
  readonly entry: number | null;
  readonly sl: number | null;
  readonly tp1: number | null;
  readonly tp2: number | null;
  readonly provider: string | null;
  readonly providerValidation: Validation;
  readonly indicator: string | null;
  readonly indicatorValidation: Validation;
  readonly maStrategy?: MaStrategy | null;
  readonly timeframeValidation: Validation;
  readonly marketValidation: Validation;
  readonly stale: boolean | null;
  readonly freshness: Freshness;
  readonly freshnessReason: string;
  readonly outcome: Outcome;
  readonly outcomeText: string;
  readonly outcomeAt: number | null;
  readonly outcomeR: number | null;
  readonly reachedReference: 'TP1' | 'TP2' | null;
  readonly status: string;
  readonly quality: readonly string[];
  readonly recordStatus: string;
}
export interface OrderRecord {
  readonly key: string;
  readonly id: string;
  readonly market: string;
  readonly timeframe: string;
  readonly at: number | null;
  readonly analysisId: string | null;
  readonly analysisKey: string | null;
  readonly status: string;
  readonly detail: string;
  readonly source: string;
  readonly analysis: AnalysisRecord | null;
}
export interface HistoryRecord {
  readonly key: string;
  readonly id: string;
  readonly kind: 'analysis' | 'order';
  readonly market: string;
  readonly timeframe: string;
  readonly at: number | null;
  readonly analysisId: string | null;
  readonly analysisKey: string | null;
  readonly entry: number | null;
  readonly sl: number | null;
  readonly tp1: number | null;
  readonly tp2: number | null;
  readonly outcome: string;
  readonly source: string;
  readonly status: string;
}
export interface Collected { readonly analyses: readonly AnalysisRecord[]; readonly orders: readonly OrderRecord[]; readonly history: readonly HistoryRecord[]; readonly rejected: number; readonly unreadable: readonly string[] }
export interface Selection { readonly ok: boolean; readonly record: AnalysisRecord | null; readonly reason: string | null }

const own = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 180): string | null => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const pos = (v: unknown): number | null => { const n = num(v); return n !== null && n > 0 ? n : null; };
const ms = (v: unknown): number | null => { const n = pos(v); if (n === null) return null; const t = n < 1e11 ? n * 1000 : n; return t <= 8.64e15 ? t : null; };
const canonical = (v: string): string => v.replace(/[^A-Z0-9]/gi, '').toUpperCase();
const marketOf = (s: string) => MARKETS.find(m => canonical(m.display) === canonical(s) || canonical(m.symbol) === canonical(s)) ?? null;
export function marketDisplay(s: string): string { return marketOf(s)?.display ?? s; }
export function marketValid(s: string): boolean { return !!marketOf(s); }
export function timeframe(value: unknown): Timeframe | null {
  const t = text(value, 16)?.toUpperCase(); if (!t) return null;
  const aliases: Readonly<Record<string, Timeframe>> = { '1M': 'M1', '5M': 'M5', '15M': 'M15', '30M': 'M30', '1H': 'H1', '2H': 'H2', '4H': 'H4', '1D': 'D1' };
  return Object.hasOwn(TIMEFRAMES, t) ? t as Timeframe : aliases[t] ?? null;
}
const direction = (v: unknown): Direction => {
  const s = text(v, 30)?.toUpperCase() ?? '';
  return s === 'BUY' || s === 'UP' || s === 'BULLISH' || s.includes('BULLISH') ? 'BUY' : s === 'SELL' || s === 'DOWN' || s === 'BEARISH' || s.includes('BEARISH') ? 'SELL' : s === 'WAIT' ? 'WAIT' : 'NEUTRAL';
};
const status = (v: unknown): string => text(v, 90) ?? 'Not recorded';
const stringList = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(x => { const s = text(x, 180); return s ? [s] : []; }).slice(0, 12) : [];
const levels = (r: Record<string, unknown>) => ({ entry: pos(r.entry ?? r.proposed_entry), sl: pos(r.sl ?? r.stop ?? r.stop_loss ?? r.stopLoss ?? r.proposed_stop_loss ?? r.invalidation), tp1: pos(r.tp1 ?? r.t1 ?? r.tp ?? r.takeProfit), tp2: pos(r.tp2 ?? r.t2) });
const recordStrategy = (raw: unknown): MaStrategy | null => {
  if (!own(raw)) return null;
  const ev = own(raw.evidence) ? raw.evidence : {}, ind = own(raw.indicators) ? raw.indicators : {}, readings = own(ev.readings) ? ev.readings : {}, analysis = own(raw.analysis) ? raw.analysis : {};
  return readMaStrategy(raw.maStrategy) ?? readMaStrategy(ind.maStrategy) ?? readMaStrategy(ev.maStrategy) ?? readMaStrategy(readings.maStrategy) ?? readMaStrategy(analysis.maStrategy);
};

/** Same two-period + settle rule as the analysis contract; only an original timestamp is used, never now as data time. */
export function freshnessOf(r: { at: number | null; dataAt: number | null; expiresAt: number | null; timeframe: string; stale: boolean | null; status: string }, now: number): { state: Freshness; reason: string } {
  if (r.stale === true || /^(STALE|EXPIRED|INVALIDATED|AMBIGUOUS|UNVERIFIABLE)$/i.test(r.status)) return { state: 'STALE', reason: 'The source explicitly recorded stale, expired, invalidated or unverifiable data.' };
  if (r.expiresAt !== null && r.expiresAt <= now) return { state: 'STALE', reason: 'The original expiry timestamp has passed.' };
  const at = r.dataAt ?? r.at;
  if (at === null) return { state: 'UNVERIFIED', reason: 'No original or provider timestamp was recorded.' };
  if (at > now + 30_000) return { state: 'STALE', reason: 'The original timestamp is ahead of the current clock.' };
  const tf = timeframe(r.timeframe);
  if (tf && now - at > (TIMEFRAMES[tf] * 2 + 60) * 1000) return { state: 'STALE', reason: `The original ${r.dataAt === null ? 'record' : 'market-data'} timestamp is older than two ${tf} periods plus 60 seconds; it remains available as history.` };
  if (r.stale === false && r.dataAt !== null) return { state: 'FRESH', reason: 'The source marked the data current and its recorded timestamp is inside the timeframe freshness window.' };
  return { state: 'UNVERIFIED', reason: r.dataAt === null ? 'No provider-data timestamp was recorded; the original record time alone cannot verify live freshness.' : 'The source did not explicitly confirm freshness.' };
}

function providerValidation(market: string, provider: string | null): Validation {
  if (market === 'USOIL' || market === 'UKOIL') return 'INVALID';
  if (provider === null) return 'UNVERIFIED';
  return /^(unavailable|none|unknown|not (available|configured|recorded))$/i.test(provider) ? 'INVALID' : 'VALID';
}
function build(source: Source, rawId: unknown, market: unknown, tf: unknown, at: unknown, opts: Partial<AnalysisRecord> = {}): AnalysisRecord | null {
  const id = text(rawId, 250), m = text(market, 80), rawTf = text(tf, 32);
  if (!id || !m) return null;
  const display = marketDisplay(m), known = marketValid(m), t = timeframe(rawTf);
  const r: AnalysisRecord = {
    key: source + ':' + id, id, source, market: display, symbol: marketOf(m)?.symbol ?? m, timeframe: t ?? rawTf ?? '', rawTimeframe: rawTf ?? '', at: ms(at), atKind: 'Original record timestamp', dataAt: null, expiresAt: null, maStrategy: null,
    direction: 'NEUTRAL', entry: null, sl: null, tp1: null, tp2: null, provider: null, providerValidation: 'UNVERIFIED', indicator: null, indicatorValidation: 'UNVERIFIED', timeframeValidation: t ? 'VALID' : rawTf ? 'INVALID' : 'UNVERIFIED', marketValidation: known ? 'VALID' : 'INVALID', stale: null,
    freshness: 'UNVERIFIED', freshnessReason: '', outcome: 'UNKNOWN', outcomeText: 'Not recorded', outcomeAt: null, outcomeR: null, reachedReference: null, status: 'Not recorded', quality: [], recordStatus: 'Original record', ...opts
  };
  return { ...r, providerValidation: providerValidation(display, r.provider) };
}

function outcome(r: Record<string, unknown>, source: Source): Partial<AnalysisRecord> {
  const s = status(r.status).toUpperCase(), reason = text(r.reason ?? r.note, 160), at = ms(r.closedAt ?? r.resolvedAt ?? r.lastEvaluatedAt);
  if (source === 'sniper') {
    const o: Record<string, [Outcome, string]> = { CORRECT: ['REACHED', 'Later candles reached the target first'], INCORRECT: ['NOT_REACHED', 'Later candles reached the stop first'], UNRESOLVED: ['NOT_REACHED', 'Neither level reached within the recorded window'], OPEN: ['OPEN', 'Still followed'], NONE: ['UNKNOWN', 'No direction to follow'] };
    const x = o[s]; return { outcome: x?.[0] ?? 'UNKNOWN', outcomeText: x?.[1] ?? 'Not recorded', outcomeAt: at, outcomeR: num(r.rrAchieved), reachedReference: s === 'CORRECT' ? 'TP1' : null };
  }
  if (source === 'scanner') {
    const o: Record<string, [Outcome, string]> = { SIM_TP: ['REACHED', 'Simulated TP1 reference reached; not a fill'], SIM_SL: ['NOT_REACHED', 'Simulated stop reference reached; not a fill'], ACTIVE: ['OPEN', 'Active entry window'], TRACKING: ['OPEN', 'Tracking recorded references'], INVALIDATED: ['INVALIDATED', 'Engine withdrew the direction'], EXPIRED: ['UNKNOWN', 'Expired; no trade outcome inferred'] };
    const x = o[s]; return { outcome: x?.[0] ?? 'UNKNOWN', outcomeText: x?.[1] ?? 'Not recorded', outcomeAt: at, reachedReference: s === 'SIM_TP' ? 'TP1' : null };
  }
  if (source === 'service') {
    if (s === 'TP1_OBSERVED' || s === 'TP2_OBSERVED') return { outcome: 'REACHED', outcomeText: (s === 'TP2_OBSERVED' ? 'TP2' : 'TP1') + ' reference observed; not a fill', outcomeAt: at, reachedReference: s === 'TP2_OBSERVED' ? 'TP2' : 'TP1' };
    if (s === 'INVALIDATED' && /STOP_REFERENCE/.test(reason ?? '')) return { outcome: 'NOT_REACHED', outcomeText: 'Stop reference observed; not a fill', outcomeAt: at };
    if (s === 'ACTIVE') return { outcome: 'OPEN', outcomeText: 'Active signal; not a fill', outcomeAt: null };
    if (s === 'INVALIDATED') return { outcome: 'INVALIDATED', outcomeText: reason ?? 'Invalidated; no trade outcome inferred', outcomeAt: at };
    return { outcome: 'UNKNOWN', outcomeText: reason ?? (s === 'Not recorded' ? 'Not recorded' : s.replaceAll('_', ' ')), outcomeAt: s === 'EXPIRED' || s === 'AMBIGUOUS' || s === 'UNVERIFIABLE' ? at : null };
  }
  if (source === 'alerts') {
    if (s === 'COMPLETED') return { outcome: 'REACHED', outcomeText: 'Alert recorded a target reference; not a fill', outcomeAt: at };
    if (s === 'INVALIDATED') return { outcome: 'INVALIDATED', outcomeText: 'Alert invalidated; no fill inferred', outcomeAt: at };
    return { outcome: s === 'ACTIVE' || s === 'CONFIRMED' ? 'OPEN' : 'UNKNOWN', outcomeText: status(r.status), outcomeAt: at };
  }
  return { outcome: 'UNKNOWN', outcomeText: status(r.status), outcomeAt: at };
}

function indicators(...values: unknown[]): { indicator: string | null; indicatorValidation: Validation } {
  const names = new Set<string>();
  for (const value of values) {
    if (!own(value)) continue;
    for (const [key, raw] of Object.entries(value)) {
      if (!['rsi','macd','bollinger','ema20','ema50','ema200','atr','breakout','swing','trend','biasScore'].includes(key)) continue;
      if (num(raw) !== null || typeof raw === 'boolean' || (typeof raw === 'string' && text(raw)) || (own(raw) && Object.values(raw).some(v => num(v) !== null))) names.add(key);
    }
  }
  return { indicator: names.size ? [...names].slice(0, 12).join(', ') : null, indicatorValidation: names.size ? 'VALID' : 'UNVERIFIED' };
}

export function serviceRecord(raw: unknown): AnalysisRecord | null {
  if (!own(raw)) return null;
  const id = text(raw.id, 80) ?? text(raw.signal_id, 80);
  if (!id || !/^[a-f0-9]{64}$/.test(id) || (text(raw.signal_id, 80) && raw.signal_id !== id)) return null;
  const ev = own(raw.evidence) ? raw.evidence : {}, readings = own(ev.readings) ? ev.readings : null;
  const original = ms(raw.generated_at) ?? ms(raw.createdAt) ?? ms(raw.candleCloseAt);
  const dataAt = ms(raw.candleCloseAt) ?? ms(raw.quote_timestamp) ?? ms(readings?.observedAt);
  const ind = indicators(readings, raw.indicators);
  const quality = stringList(ev.conflicts);
  if (typeof ev.closedCandles === 'number') quality.push(`${ev.closedCandles} closed candles recorded`);
  if (typeof ev.breakoutConfirmed === 'boolean') quality.push(`Breakout confirmation: ${ev.breakoutConfirmed ? 'yes' : 'no'}`);
  if (ev.news === 'UNVERIFIED') quality.push('News not verified');
  if (ev.spread === 'UNVERIFIED') quality.push('Spread not verified');
  const r = build('service', id, raw.symbol ?? raw.instrument, raw.timeframe, original, {
    ...levels(raw), ...outcome(raw, 'service'), outcomeR: num(raw.rrAchieved), atKind: raw.generated_at || raw.createdAt ? 'Original generation timestamp' : 'Original candle-close timestamp (generation not recorded)', dataAt, expiresAt: ms(raw.expiresAt ?? raw.expiry), direction: direction(raw.side ?? raw.direction),
    provider: text(raw.market_data_source ?? raw.source, 100), indicator: ind.indicator, indicatorValidation: ind.indicatorValidation, maStrategy: recordStrategy(raw),
    stale: raw.stale === true ? true : raw.stale === false ? false : typeof ev.closedCandles === 'number' && ev.closedCandles >= 60 && ev.breakoutConfirmed === true && !!text(raw.market_data_source ?? raw.source, 100) && ['ACTIVE', 'TP1_OBSERVED', 'TP2_OBSERVED'].includes(String(raw.status)) ? false : null, status: status(raw.status), quality
  });
  if (r && Array.isArray(raw.proposed_take_profit)) return { ...r, tp1: r.tp1 ?? pos(raw.proposed_take_profit[0]), tp2: r.tp2 ?? pos(raw.proposed_take_profit[1]) };
  return r;
}

export function localRecord(source: Source, raw: unknown): AnalysisRecord | null {
  const r = localRecordRaw(source, raw);
  return r ? { ...r, maStrategy: recordStrategy(raw) } : null;
}

function localRecordRaw(source: Source, raw: unknown): AnalysisRecord | null {
  if (!own(raw)) return null;
  if (source === 'service') return serviceRecord(raw);
  if (source === 'scanner') {
    const r = build(source, raw.id, raw.symbol, raw.timeframe, raw.generatedAt, { ...levels(raw), ...outcome(raw, source), expiresAt: ms(raw.expiresAt), provider: text(raw.source, 100), direction: direction(raw.side), status: status(raw.status), quality: typeof raw.confidence === 'number' ? [`Scanner score: ${raw.confidence}`] : [] });
    return r;
  }
  if (source === 'sniper') {
    const models = Array.isArray(raw.models) ? raw.models.filter(own).map(m => text(m.id, 60)).filter((x): x is string => !!x) : [];
    return build(source, raw.id, raw.display, raw.tf, raw.at, { ...levels(raw), ...outcome({ ...raw, status: raw.outcome }, source), direction: direction(raw.direction), status: status(raw.outcome), quality: [...models.map(m => 'Model: ' + m), ...(typeof raw.score === 'number' ? [`Scanner score: ${raw.score}`] : [])], ...indicators(raw.indicators) });
  }
  if (source === 'signals') return build(source, raw.id, raw.symbol, raw.timeframe, raw.at, { ...levels(raw), direction: direction(raw.direction), status: status(raw.status), stale: typeof raw.stale === 'boolean' ? raw.stale : null, provider: text(raw.provider ?? raw.source, 100), quality: raw.stale === true ? ['Stale data at the original analysis time'] : [] });
  if (source === 'proscalper') {
    const l = own(raw.levels) ? raw.levels : {}, factors = Array.isArray(raw.factors) ? raw.factors.filter(own) : [];
    const evidence = factors.filter(f => num(f.value) !== null).map(f => text(f.id, 40)).filter((v): v is string => !!v);
    return build(source, raw.id, raw.symbol, raw.tf, raw.at, { ...levels(l), direction: direction(raw.direction), status: status(raw.condition), dataAt: ms(raw.candleT), quality: stringList(raw.explanation), indicator: evidence.length ? evidence.join(', ') : null, indicatorValidation: evidence.length ? 'VALID' : 'UNVERIFIED' });
  }
  if (source === 'intelligence') {
    const q = typeof raw.coverage === 'number' && Number.isFinite(raw.coverage) ? [`Recorded evidence coverage: ${Math.round(raw.coverage)}%`] : [];
    const tfs = typeof raw.tfs === 'string' ? raw.tfs.split(',').filter(Boolean) : [];
    const single = tfs.length === 1 ? timeframe(tfs[0]) : null, tf = single ?? '';
    return build(source, raw.id, raw.symbol || raw.instrument, tfs.length > 1 ? tfs.join(', ') : tfs[0] ?? '', raw.at, { timeframe: tf, direction: direction(raw.dir ?? raw.classification), dataAt: ms(raw.priceAt), provider: null, status: raw.validated === true ? 'Validated brief' : 'Not validated', quality: [...q, ...(tfs.length > 1 ? ['Multiple timeframes recorded: ' + tfs.join(', ')] : [])], timeframeValidation: tfs.length > 1 ? 'UNVERIFIED' : tf ? 'VALID' : tfs.length ? 'INVALID' : 'UNVERIFIED' });
  }
  if (source === 'alerts') {
    if (raw.demo === true || raw.origin === 'demo' || (raw.origin === 'system' && !marketValid(String(raw.instrument ?? '')))) return null;
    const l = own(raw.levels) ? raw.levels : {}, ev = own(raw.evidence) ? raw.evidence : {};
    const frames = Array.isArray(raw.frames) ? raw.frames.map(timeframe).filter((v): v is Timeframe => v !== null) : [];
    const single = timeframe(raw.timeframe), multi = !single && frames.length > 1;
    const ind = indicators(ev.readings, raw.indicators);
    const r = build(source, raw.id, raw.instrument, raw.timeframe, raw.createdAt, { ...levels(l), ...outcome(raw, source), timeframe: single ?? (frames.length === 1 ? frames[0] as Timeframe : ''), direction: direction(raw.direction), status: status(raw.status), provider: text(raw.dataSource, 100), dataAt: ms(ev.observedAt), expiresAt: ms(raw.expiresAt), quality: stringList([raw.explanation, ev.notice]), ...ind, timeframeValidation: single || frames.length === 1 ? 'VALID' : multi || raw.timeframe === '—' || !text(raw.timeframe, 32) ? 'UNVERIFIED' : 'INVALID' });
    return r;
  }
  if (source === 'state') return build(source, raw.id, raw.symbol, raw.tf, raw.at, { dataAt: ms(raw.candleT), status: status(raw.title), quality: stringList([raw.detail]) });
  return null;
}

export function withFreshness(r: AnalysisRecord, now: number): AnalysisRecord {
  const f = freshnessOf(r, now);
  const q = [...r.quality];
  if (r.marketValidation === 'INVALID') q.unshift('Market is not in the 19-market catalogue. No provider is inferred.');
  if (r.providerValidation === 'INVALID' && (r.market === 'USOIL' || r.market === 'UKOIL')) q.unshift('No price or candle provider for ' + r.market + ' is configured in this app.');
  if (r.providerValidation === 'INVALID' && r.market !== 'USOIL' && r.market !== 'UKOIL') q.unshift('The source explicitly recorded an unavailable provider.');
  if (r.timeframeValidation === 'INVALID') q.unshift('Unsupported timeframe: ' + (r.rawTimeframe || 'not recorded'));
  if (r.timeframeValidation === 'UNVERIFIED') q.unshift('No single supported timeframe was recorded.');
  if (r.entry !== null && r.sl !== null && r.entry === r.sl) q.unshift('Entry and stop are equal; risk distance is unavailable.');
  if (r.direction === 'BUY' || r.direction === 'SELL') {
    const d = r.direction === 'BUY' ? 1 : -1;
    if (r.entry !== null && r.sl !== null && (r.sl - r.entry) * d >= 0) q.unshift('Recorded stop is not on the invalidation side of entry.');
    if (r.entry !== null && r.tp1 !== null && (r.tp1 - r.entry) * d <= 0) q.unshift('Recorded TP1 is not on the target side of entry.');
    if (r.entry !== null && r.tp2 !== null && (r.tp2 - r.entry) * d <= 0) q.unshift('Recorded TP2 is not on the target side of entry.');
  }
  return { ...r, freshness: f.state, freshnessReason: f.reason, quality: [...new Set(q)], recordStatus: r.marketValidation === 'INVALID' || r.timeframeValidation === 'INVALID' ? 'Rejected – identity invalid' : r.providerValidation === 'INVALID' ? 'Historical – provider unavailable' : f.state === 'STALE' ? 'Historical – stale for current preview' : f.state === 'UNVERIFIED' ? 'Historical – freshness unverified' : 'Recorded – current freshness evidence' };
}

const storageKeys: Partial<Record<Source, string>> = { scanner: 'shelricktech-market-scanner-history-v1', sniper: 'sniperScan.perf.v1', signals: 'shelricktech-signal-analyzer-history-v1', proscalper: 'shelricktech-proscalper-v1', intelligence: 'shelricktech-intel-history-v1', alerts: 'shelricktech-sniper-alerts-v1', state: 'shelricktech-market-state-alerts-v1' };
const json = (storage: Pick<Storage, 'getItem'> | null, key: string): unknown => { const raw = storage?.getItem(key); return raw ? JSON.parse(raw) : null; };

export function collectWorkspace(storage: Pick<Storage, 'getItem'> | null, serviceRows: readonly unknown[], now: number): Collected {
  const analyses: AnalysisRecord[] = [], orders: OrderRecord[] = [], unreadable: string[] = [];
  let rejected = 0;
  const add = (r: AnalysisRecord | null) => { if (r) analyses.push(withFreshness(r, now)); else rejected++; };
  for (const raw of serviceRows) add(serviceRecord(raw));
  for (const source of Object.keys(storageKeys) as Source[]) {
    try {
      if (source === 'intelligence' && storage) {
        const checked = readIntelHistory(storage); rejected += checked.tampered; if (checked.error) unreadable.push(SOURCE_LABEL[source]);
        for (const raw of checked.records.slice(0, 600)) add(localRecord(source, raw));
        continue;
      }
      const v = json(storage, storageKeys[source] as string);
      if (v === null) continue;
      const rows = source === 'proscalper' ? own(v) ? v.history : null : source === 'alerts' ? own(v) ? v.alerts : null : v;
      if (!Array.isArray(rows)) { unreadable.push(SOURCE_LABEL[source]); continue; }
      for (const raw of rows.slice(0, 600)) { const r = localRecord(source, raw); if (source === 'alerts' && own(raw) && (raw.demo === true || raw.origin === 'demo' || (raw.origin === 'system' && !marketValid(String(raw.instrument ?? ''))))) continue; add(r); }
    } catch { unreadable.push(SOURCE_LABEL[source]); }
  }
  try {
    const raw = json(storage, 'sniperScan.orders.v1');
    if (raw !== null && !Array.isArray(raw)) unreadable.push('Sniper Entry order records');
    if (Array.isArray(raw)) for (const x of raw.slice(0, 300)) {
      if (!own(x) || !text(x.key, 250)) { rejected++; continue; }
      const key = text(x.key, 250) as string, parts = key.split('|'), market = text(x.display, 80) ?? parts[0] ?? '', tf = timeframe(parts[1]) ?? '';
      const linked = analyses.find(a => a.source === 'sniper' && a.id === key) ?? null;
      orders.push({ key: 'order:' + key, id: key, market: marketDisplay(market), timeframe: tf, at: ms(x.at), analysisId: linked?.id ?? null, analysisKey: linked?.key ?? null, status: status(x.status), detail: text(x.detail, 200) ?? '', source: 'Sniper Entry order records (this device)', analysis: linked });
    }
  } catch { unreadable.push('Sniper Entry order records'); }
  const unique = [...new Map(analyses.map(r => [r.key, r])).values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.key.localeCompare(b.key));
  const history: HistoryRecord[] = unique.map(r => ({ key: r.key, id: r.id, kind: 'analysis', market: r.market, timeframe: r.timeframe, at: r.at, analysisId: r.id, analysisKey: r.key, entry: r.entry, sl: r.sl, tp1: r.tp1, tp2: r.tp2, outcome: r.outcomeText, source: SOURCE_LABEL[r.source], status: r.recordStatus }));
  for (const o of orders) history.push({ key: o.key, id: o.id, kind: 'order', market: o.market, timeframe: o.timeframe, at: o.at, analysisId: o.analysisId, analysisKey: o.analysisKey, entry: o.analysis?.entry ?? null, sl: o.analysis?.sl ?? null, tp1: o.analysis?.tp1 ?? null, tp2: o.analysis?.tp2 ?? null, outcome: o.analysis?.outcomeText ?? 'Not recorded; order status is not a fill', source: o.source, status: o.status + (o.detail ? ' · ' + o.detail : '') });
  history.sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.key.localeCompare(b.key));
  return { analyses: unique, orders, history, rejected, unreadable };
}

/** Selection never repairs the record. A mismatch refuses it; stale records remain inspectable as history only. */
export function selectRecord(rows: readonly AnalysisRecord[], key: string, market = '', tf = ''): Selection {
  const record = rows.find(r => r.key === key) ?? null;
  if (!record) return { ok: false, record: null, reason: 'Analysis ID not found in the available records.' };
  if (market && canonical(record.market) !== canonical(market)) return { ok: false, record: null, reason: 'Market mismatch: the selected record belongs to ' + record.market + '.' };
  if (tf && timeframe(tf) !== timeframe(record.timeframe)) return { ok: false, record: null, reason: 'Timeframe mismatch: the selected record is ' + (record.rawTimeframe || 'not recorded') + '.' };
  if (record.marketValidation === 'INVALID' || record.timeframeValidation === 'INVALID') return { ok: false, record, reason: 'Invalid market or timeframe. The original record is preserved but is rejected for preview.' };
  if (record.providerValidation === 'INVALID') return { ok: false, record, reason: 'The recorded provider is unavailable or not configured for this market. The original remains available for historical inspection.' };
  if (record.freshness === 'STALE') return { ok: false, record, reason: 'Stale market data: rejected for current preview. The original remains available for historical inspection.' };
  return { ok: true, record, reason: null };
}

export function sameOriginal(a: AnalysisRecord, b: AnalysisRecord): boolean {
  return a.id === b.id && canonical(a.market) === canonical(b.market) && a.timeframe === b.timeframe && a.at === b.at && (['entry', 'sl', 'tp1', 'tp2'] as const).every(k => a[k] === b[k]);
}

export interface TargetDemo { readonly ok: boolean; readonly reason: string | null; readonly targetR: number | null; readonly targetPrice: number | null; readonly historicalR: number | null; readonly progress: number | null; readonly state: 'REACHED' | 'NOT_REACHED' | 'UNKNOWN'; readonly at: number | null; readonly basis: string }
export function targetDemo(record: AnalysisRecord | null, input: string, now: number): TargetDemo {
  const empty = (reason: string): TargetDemo => ({ ok: false, reason, targetR: null, targetPrice: null, historicalR: null, progress: null, state: 'UNKNOWN', at: null, basis: 'No account data is connected or used.' });
  if (!record) return empty('Select an analysis to compare its recorded references.');
  if (record.marketValidation !== 'VALID' || record.timeframeValidation !== 'VALID') return empty('The selected market/timeframe is invalid or unverified; no demonstration is calculated.');
  if (record.providerValidation === 'INVALID') return empty('The recorded provider is unavailable or not configured; no demonstration is calculated.');
  if (record.freshness === 'STALE') return empty('Stale market data is not accepted for a current demonstration; the original remains available as history.');
  if (record.direction !== 'BUY' && record.direction !== 'SELL') return empty('A recorded BUY or SELL direction is required.');
  if (record.entry === null || record.sl === null) return empty('Entry and stop must both be present in the original record.');
  const risk = Math.abs(record.entry - record.sl), side = record.direction === 'BUY' ? 1 : -1;
  if (!(risk > 0) || (record.sl - record.entry) * side >= 0) return empty('The recorded entry and stop do not define valid directional risk.');
  const targetR = input.trim() && Number.isFinite(Number(input)) ? Number(input) : null;
  if (targetR === null || targetR <= 0 || targetR > 100) return empty('Enter an example target between 0.01 and 100 R (inclusive); no default is assumed.');
  if (targetR < 0.01) return empty('The example target must be at least 0.01 R.');
  const targetPrice = record.entry + side * risk * targetR;
  if (!Number.isFinite(targetPrice) || targetPrice <= 0) return empty('The example target produces an invalid price.');
  const historicalR = record.outcomeR;
  let state: TargetDemo['state'] = 'UNKNOWN', basis = 'No historical R measurement is recorded for this analysis.';
  let progress = historicalR === null ? null : Math.max(0, Math.min(100, historicalR / targetR * 100));
  if (historicalR !== null) { state = historicalR >= targetR ? 'REACHED' : 'NOT_REACHED'; basis = 'Historical R recorded by the source; not an account result.'; }
  else if (record.reachedReference) {
    const ref = record.reachedReference === 'TP2' ? record.tp2 : record.tp1;
    if (ref !== null) {
      const refR = (ref - record.entry) * side / risk;
      if (refR > 0 && targetR <= refR) { state = 'REACHED'; progress = 100; basis = 'The source recorded this reference as reached; not a fill.'; }
      else if (refR > 0) basis = 'The source recorded a lower target reference; it does not establish whether this higher target was reached.';
    }
  } else if (record.outcome === 'NOT_REACHED') { state = 'NOT_REACHED'; progress = 0; basis = 'The source explicitly recorded a stop first or no level in its window; not an account result.'; }
  if (record.at !== null && record.at > now + 30_000) return empty('The original timestamp is in the future; no demonstration is calculated.');
  return { ok: true, reason: null, targetR, targetPrice, historicalR, progress, state, at: record.outcomeAt, basis };
}
