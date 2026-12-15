/*
 * Sniper Alert Centre — derived views: filters, sorting, summary counts, the
 * priority alert, the analysis-factor table, history analytics and CSV export.
 * All pure; everything is computed from the alerts the engines produced.
 */
import type { Alert, AlertKind, AlertStatus, AssetClass, Direction, Timeframe } from './types.ts';
import { STATUS_LABEL } from './types.ts';
import { effectiveStatus, isOpen, wasConfirmed } from './lifecycle.ts';
import { reasonText } from './sources.ts';

/* ------------------------------------------------------------------ filters */

export type StatusFilter = 'all' | 'new' | 'active' | 'developing' | 'confirmed' | 'invalidated' | 'expired' | 'warnings' | 'archived';
export type SortKey = 'newest' | 'oldest' | 'confHigh' | 'confLow' | 'instrument' | 'timeframe' | 'status';

export interface Filters {
  readonly status: StatusFilter;
  readonly market: AssetClass | 'all';
  readonly instrument: string;
  readonly timeframes: readonly Timeframe[];
  readonly directions: readonly Direction[];
  readonly kinds: readonly AlertKind[];
  readonly origin: 'all' | 'durable' | 'browser' | 'system';
  readonly from: string; /* yyyy-mm-dd, local day; '' = open */
  readonly to: string;
  readonly confMin: number | null;
  readonly confMax: number | null;
  readonly includeUnscored: boolean;
  readonly query: string;
  readonly sort: SortKey;
}

export const DEFAULT_FILTERS: Filters = {
  status: 'all', market: 'all', instrument: '', timeframes: [], directions: [], kinds: [], origin: 'all',
  from: '', to: '', confMin: null, confMax: null, includeUnscored: true, query: '', sort: 'newest'
};

export const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'new', 'active', 'developing', 'confirmed', 'invalidated', 'expired', 'warnings', 'archived'];
export const STATUS_FILTER_LABEL: Readonly<Record<StatusFilter, string>> = {
  all: 'All alerts', new: 'New', active: 'Active', developing: 'Developing', confirmed: 'Confirmed', invalidated: 'Invalidated', expired: 'Expired', warnings: 'System warnings', archived: 'Archived'
};
export const SORT_LABEL: Readonly<Record<SortKey, string>> = {
  newest: 'Newest', oldest: 'Oldest', confHigh: 'Highest confidence', confLow: 'Lowest confidence', instrument: 'Instrument', timeframe: 'Timeframe', status: 'Alert status'
};

export const isWarning = (a: Pick<Alert, 'origin'>): boolean => a.origin === 'system';

export interface ViewCtx { readonly now: number; readonly seen: ReadonlySet<string>; readonly archived: ReadonlySet<string> }

export const isArchived = (a: Alert, ctx: ViewCtx): boolean => a.status === 'ARCHIVED' || ctx.archived.has(a.id);
/** "New": not yet opened by the user, still current (an expired or archived alert is never new). */
export function isNew(a: Alert, ctx: ViewCtx): boolean {
  if (isArchived(a, ctx) || ctx.seen.has(a.id)) return false;
  const st = effectiveStatus(a, ctx.now);
  return st === 'NEW' || st === 'DEVELOPING' || st === 'CONFIRMED' || st === 'ACTIVE';
}

function matchesStatus(a: Alert, f: StatusFilter, ctx: ViewCtx): boolean {
  const st = effectiveStatus(a, ctx.now);
  const archived = isArchived(a, ctx);
  if (f === 'archived') return archived;
  if (archived) return false;
  switch (f) {
    case 'all': return true;
    case 'new': return isNew(a, ctx);
    case 'active': return st === 'CONFIRMED';
    case 'developing': return st === 'DEVELOPING';
    case 'confirmed': return !isWarning(a) && wasConfirmed(a);
    case 'invalidated': return st === 'INVALIDATED';
    case 'expired': return st === 'EXPIRED';
    case 'warnings': return isWarning(a) && st === 'ACTIVE';
    default: return true;
  }
}

/** Local calendar day bounds of a yyyy-mm-dd string (the user's device zone). */
export function dayStart(d: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isFinite(t) ? t : null;
}

export function applyFilters(list: readonly Alert[], f: Filters, ctx: ViewCtx): Alert[] {
  const q = f.query.trim().toLowerCase();
  const from = dayStart(f.from), toStart = dayStart(f.to), to = toStart === null ? null : toStart + 86_400_000;
  const out = list.filter(a => {
    if (!matchesStatus(a, f.status, ctx)) return false;
    if (f.market !== 'all' && a.assetClass !== f.market) return false;
    if (f.instrument && a.instrument !== f.instrument) return false;
    if (f.origin !== 'all' && a.origin !== f.origin && !(f.origin === 'system' && a.origin === 'system')) return false;
    if (f.timeframes.length && !a.frames.some(t => f.timeframes.includes(t))) return false;
    if (f.directions.length && !(a.direction && f.directions.includes(a.direction))) return false;
    if (f.kinds.length && !f.kinds.includes(a.kind)) return false;
    if (from !== null && a.createdAt < from) return false;
    if (to !== null && a.createdAt >= to) return false;
    if (f.confMin !== null || f.confMax !== null) {
      if (a.confidence === null) { if (!f.includeUnscored) return false; }
      else {
        if (f.confMin !== null && a.confidence < f.confMin) return false;
        if (f.confMax !== null && a.confidence > f.confMax) return false;
      }
    } else if (!f.includeUnscored && a.confidence === null) return false;
    if (q) {
      const hay = [a.instrument, a.title, a.explanation, a.dataSource, a.sourceEngine, a.signalId ?? '', a.id, STATUS_LABEL[effectiveStatus(a, ctx.now)], a.timeframe, a.direction ?? ''].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  return sortAlerts(out, f.sort, ctx.now);
}

const STATUS_ORDER: readonly AlertStatus[] = ['ACTIVE', 'CONFIRMED', 'DEVELOPING', 'NEW', 'WAITING', 'COMPLETED', 'INVALIDATED', 'UNVERIFIABLE', 'EXPIRED', 'RESOLVED', 'ARCHIVED'];
const TF_ORDER: readonly Timeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
const tfRank = (a: Alert): number => a.frames.length ? Math.min(...a.frames.map(t => TF_ORDER.indexOf(t))) : 99;

export function sortAlerts(list: Alert[], key: SortKey, now: number): Alert[] {
  const byNew = (a: Alert, b: Alert) => b.createdAt - a.createdAt || a.id.localeCompare(b.id);
  const conf = (a: Alert, dir: 1 | -1) => (a.confidence === null ? (dir === 1 ? -1 : 101) : a.confidence);
  const cmp: Record<SortKey, (a: Alert, b: Alert) => number> = {
    newest: byNew,
    oldest: (a, b) => -byNew(a, b),
    confHigh: (a, b) => conf(b, 1) - conf(a, 1) || byNew(a, b),
    confLow: (a, b) => conf(a, -1) - conf(b, -1) || byNew(a, b),
    instrument: (a, b) => a.instrument.localeCompare(b.instrument) || byNew(a, b),
    timeframe: (a, b) => tfRank(a) - tfRank(b) || byNew(a, b),
    status: (a, b) => STATUS_ORDER.indexOf(effectiveStatus(a, now)) - STATUS_ORDER.indexOf(effectiveStatus(b, now)) || byNew(a, b)
  };
  return list.sort(cmp[key]);
}

/* ------------------------------------------------------------------ summary + priority */

export interface Summary { readonly total: number; readonly fresh: number; readonly active: number; readonly developing: number; readonly expired: number; readonly warnings: number }

export function summarize(list: readonly Alert[], ctx: ViewCtx): Summary {
  let total = 0, fresh = 0, active = 0, developing = 0, expired = 0, warnings = 0;
  for (const a of list) {
    if (isArchived(a, ctx)) continue;
    total++;
    const st = effectiveStatus(a, ctx.now);
    if (isNew(a, ctx)) fresh++;
    if (st === 'CONFIRMED') active++;
    if (st === 'DEVELOPING') developing++;
    if (st === 'EXPIRED') expired++;
    if (isWarning(a) && st === 'ACTIVE') warnings++;
  }
  return { total, fresh, active, developing, expired, warnings };
}

export type Classification = 'BUY analysis' | 'SELL analysis' | 'WAIT' | 'INVALIDATED' | 'EXPIRED' | 'WARNING';

/** The label of the priority panel. BUY/SELL only for an open, engine-classified signal. */
export function classification(a: Alert, now: number): Classification {
  if (isWarning(a)) return 'WARNING';
  const st = effectiveStatus(a, now);
  if (st === 'EXPIRED') return 'EXPIRED';
  if (st === 'INVALIDATED' || st === 'UNVERIFIABLE') return 'INVALIDATED';
  if ((st === 'CONFIRMED' || st === 'COMPLETED') && (a.direction === 'BUY' || a.direction === 'SELL')) return a.direction === 'BUY' ? 'BUY analysis' : 'SELL analysis';
  return 'WAIT';
}

/**
 * The latest important alert: an open confirmed signal, else a critical or
 * warning-level active warning, else a developing setup, else the most recent
 * outcome of the last hour. Expired alerts are never chosen as current.
 */
export function priorityAlert(list: readonly Alert[], ctx: ViewCtx): Alert | null {
  const live = list.filter(a => !isArchived(a, ctx));
  const newest = (xs: Alert[]) => xs.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
  const st = (a: Alert) => effectiveStatus(a, ctx.now);
  return newest(live.filter(a => !isWarning(a) && st(a) === 'CONFIRMED'))
    ?? newest(live.filter(a => isWarning(a) && st(a) === 'ACTIVE' && a.severity === 'critical'))
    ?? newest(live.filter(a => isWarning(a) && st(a) === 'ACTIVE' && a.severity === 'warning'))
    ?? newest(live.filter(a => !isWarning(a) && st(a) === 'DEVELOPING'))
    ?? newest(live.filter(a => !isWarning(a) && ['INVALIDATED', 'COMPLETED', 'UNVERIFIABLE'].includes(st(a)) && ctx.now - a.updatedAt < 3_600_000));
}

/** Confidence bands of actual engine scores; unscored alerts are a band of their own. */
export const CONF_BANDS: ReadonlyArray<{ readonly id: string; readonly label: string; readonly min: number | null; readonly max: number | null }> = [
  { id: 'unscored', label: 'Not scored', min: null, max: null },
  { id: 'lt50', label: 'Below 50', min: 0, max: 49.999 },
  { id: '50-69', label: '50–69', min: 50, max: 69.999 },
  { id: '70-84', label: '70–84', min: 70, max: 84.999 },
  { id: '85', label: '85 and above', min: 85, max: 100 }
];
export function bandOf(c: number | null): string {
  if (c === null) return 'unscored';
  return CONF_BANDS.find(b => b.min !== null && b.max !== null && c >= b.min && c <= b.max)?.id ?? 'unscored';
}

/* ------------------------------------------------------------------ analysis factors */

export type FactorResult = 'pass' | 'fail' | 'unavailable' | 'info';
export interface Factor { readonly key: string; readonly label: string; readonly value: string; readonly interpretation: string; readonly at: number | null; readonly result: FactorResult }

const f6 = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : String(Number(v.toPrecision(7))));
const signOf = (side: Direction | null): 1 | -1 | 0 => (side === 'BUY' ? 1 : side === 'SELL' ? -1 : 0);
const aligned = (contribution: number, side: Direction | null): FactorResult => (contribution === 0 || signOf(side) === 0 ? 'info' : contribution * signOf(side) > 0 ? 'pass' : 'fail');

/**
 * The analysis factors of an alert, from the values its engine recorded. The
 * pass/fail logic is the engine's own scoring rule (server/lib/analyzer.js
 * detectSignalBias); a factor the engine did not record is "unavailable".
 */
export function factorsOf(a: Alert, news: { readonly text: string | null; readonly phase: string; readonly at: number | null } | null): Factor[] {
  const e = a.evidence, side = a.direction, r = e.readings ?? null, at = r?.observedAt ?? e.observedAt ?? null;
  const out: Factor[] = [];
  const add = (key: string, label: string, value: string, interpretation: string, result: FactorResult, when: number | null = at) => out.push({ key, label, value, interpretation, at: when, result });
  const notRecorded = e.engine === 'durable' ? 'Not recorded on this signal (it was stored before readings were kept).' : 'The browser scan returns its decision and timeframe votes, not this value.';

  /* Higher-timeframe trend */
  if (e.engine === 'browser' && e.votes) {
    const m = /(\d+h)\s*([+-]?\d+)\s*(BUY|SELL|WAIT)/i.exec(e.votes);
    if (m) add('htf', 'Higher-timeframe trend', `${m[1]} vote ${m[2]} ${m[3]?.toUpperCase()}`, 'Vote of the highest timeframe in the scan (score −5…+5; ±3 or beyond is directional).', m[3]?.toUpperCase() === side ? 'pass' : m[3]?.toUpperCase() === 'WAIT' ? 'info' : 'fail');
    else add('htf', 'Higher-timeframe trend', '—', 'No higher-timeframe vote in this reading.', 'unavailable');
  } else if (e.engine === 'durable') add('htf', 'Higher-timeframe trend', '—', 'This engine reads one timeframe; no higher-timeframe check is part of its rule.', 'unavailable');
  else add('htf', 'Higher-timeframe trend', '—', 'Not part of this alert.', 'unavailable');

  /* Market structure */
  if (e.trend) {
    const c = e.trend === 'UPTREND' ? 1 : e.trend === 'DOWNTREND' ? -1 : 0;
    add('structure', 'Market structure', e.trend, 'Close against its 20-candle average and the close 20 candles earlier (UPTREND / DOWNTREND / CONSOLIDATION).', aligned(c, side));
  } else add('structure', 'Market structure', '—', e.engine === 'browser' ? notRecorded : 'Not recorded.', 'unavailable');

  /* EMA alignment */
  if (r && r.price != null && r.ema20 != null && r.ema50 != null) {
    const c = (r.price > r.ema20 ? 1 : r.price < r.ema20 ? -1 : 0) + (r.price > r.ema50 ? 1 : r.price < r.ema50 ? -1 : 0);
    add('ema', 'EMA alignment', `price ${f6(r.price)} · EMA20 ${f6(r.ema20)} · EMA50 ${f6(r.ema50)} · EMA200 ${r.ema200 == null ? 'not computed (fewer than 200 candles)' : f6(r.ema200)}`, c === 2 ? 'Price above EMA20 and EMA50.' : c === -2 ? 'Price below EMA20 and EMA50.' : 'Price between the averages (mixed).', c === 0 ? 'info' : c * signOf(side) >= 2 ? 'pass' : c * signOf(side) > 0 ? 'info' : 'fail');
  } else add('ema', 'EMA alignment', '—', notRecorded, 'unavailable');

  /* RSI */
  if (r && r.rsi != null) {
    const v = r.rsi, c = v >= 55 && v <= 70 ? 1 : v > 70 ? -1 : v >= 30 && v <= 45 ? -1 : v < 30 ? 1 : 0;
    const zone = v > 70 ? 'above 70 (overbought zone — counts against longs)' : v >= 55 ? '55–70 (supports longs)' : v < 30 ? 'below 30 (oversold zone — counts against shorts)' : v <= 45 ? '30–45 (supports shorts)' : '45–55 (neutral)';
    add('rsi', 'RSI (14)', f6(v), 'RSI ' + zone + ', by the engine rule.', aligned(c, side));
  } else add('rsi', 'RSI (14)', '—', notRecorded, 'unavailable');

  /* MACD */
  if (r && r.macd && r.macd.histogram != null) {
    const h = r.macd.histogram;
    add('macd', 'MACD', `line ${f6(r.macd.line)} · signal ${f6(r.macd.signal)} · histogram ${f6(h)}`, h > 0 ? 'Histogram above zero.' : h < 0 ? 'Histogram below zero.' : 'Histogram at zero.', aligned(h > 0 ? 1 : h < 0 ? -1 : 0, side));
  } else add('macd', 'MACD', '—', notRecorded, 'unavailable');

  /* ATR */
  const atr = r?.atr ?? null;
  if (atr !== null && atr > 0) add('atr', 'ATR (14)', f6(atr), 'Valid; sets the stop distance (swing extreme ± 0.25 ATR).', 'pass');
  else add('atr', 'ATR (14)', '—', e.engine === 'durable' ? 'Not recorded.' : notRecorded, 'unavailable');

  /* Bollinger */
  if (r && r.bollinger && r.bollinger.upper != null && r.bollinger.lower != null && r.price != null) {
    const b = r.bollinger, p = r.price;
    add('bb', 'Bollinger Bands (20, 2)', `upper ${f6(b.upper)} · mid ${f6(b.mid)} · lower ${f6(b.lower)}`, (p > (b.upper as number) ? 'Close above the upper band.' : p < (b.lower as number) ? 'Close below the lower band.' : 'Close inside the bands.') + ' Recorded for context; not part of this engine\'s decision.', 'info');
  } else add('bb', 'Bollinger Bands (20, 2)', '—', notRecorded, 'unavailable');

  /* Support / resistance */
  if (r && r.swing && r.swing.high != null && r.swing.low != null) add('sr', 'Support and resistance', `swing high ${f6(r.swing.high)} · swing low ${f6(r.swing.low)} (last ${r.swing.bars} candles)`, 'The stop reference sits beyond the swing extreme on the risk side.', 'info');
  else add('sr', 'Support and resistance', '—', notRecorded, 'unavailable');

  /* Price action */
  if (r && r.breakout && r.breakout.close != null) {
    const b = r.breakout, buy = side === 'BUY';
    const ok = buy ? (b.close as number) > (b.open as number) && (b.close as number) > (b.previousHigh as number) : (b.close as number) < (b.open as number) && (b.close as number) < (b.previousLow as number);
    add('pa', 'Price action confirmation', `close ${f6(b.close)} · open ${f6(b.open)} · previous ${buy ? 'high ' + f6(b.previousHigh) : 'low ' + f6(b.previousLow)}`, buy ? 'A rising candle closed above the previous candle\'s high.' : 'A falling candle closed below the previous candle\'s low.', ok ? 'pass' : 'fail');
  } else if (e.engine === 'durable' && e.breakoutConfirmed) add('pa', 'Price action confirmation', 'breakout confirmed', 'The engine stored a closed-candle breakout confirmation (values not recorded on this signal).', 'pass');
  else add('pa', 'Price action confirmation', '—', notRecorded, 'unavailable');

  /* Volume */
  add('volume', 'Volume', '—', 'The candle source carries no traded volume; nothing is assumed.', 'unavailable');

  /* News */
  if (news && news.phase !== 'unknown') {
    const res: FactorResult = news.phase === 'clear' ? 'pass' : 'fail';
    add('news', 'Economic news context', news.text ?? '—', news.phase === 'clear' ? 'No high-impact release in the window (economic calendar).' : news.phase === 'aside' ? 'Inside a high-impact release window.' : 'High-impact release ahead.', res, news.at);
  } else add('news', 'Economic news context', '—', 'Economic calendar not loaded; unknown.', 'unavailable');
  return out;
}

/* ------------------------------------------------------------------ history analytics */

export interface Analytics {
  readonly generated: number;
  readonly confirmed: number;
  readonly invalidated: number;
  readonly expired: number;
  readonly completed: number;
  readonly unverifiable: number;
  readonly open: number;
  readonly perDay: ReadonlyArray<readonly [string, number]>;
  readonly confirmationRate: number | null;
  /** Closed-candle reference outcomes of confirmed signals that ended (simulated, not fills). */
  readonly simulated: { readonly target: number; readonly stop: number; readonly expired: number; readonly unverifiable: number; readonly decided: number };
}

export function analytics(list: readonly Alert[], now: number): Analytics {
  const signals = list.filter(a => !isWarning(a));
  const st = (a: Alert) => effectiveStatus(a, now);
  const count = (p: (a: Alert) => boolean) => signals.filter(p).length;
  const days = new Map<string, number>();
  for (const a of signals) { const d = new Date(a.createdAt).toISOString().slice(0, 10); days.set(d, (days.get(d) ?? 0) + 1); }
  const confirmed = count(wasConfirmed);
  const ended = signals.filter(a => wasConfirmed(a) && !isOpen({ status: st(a) }));
  const target = ended.filter(a => st(a) === 'COMPLETED').length;
  const stop = ended.filter(a => a.events.some(e => e.type === 'STOP_REACHED')).length;
  return {
    generated: signals.length, confirmed, invalidated: count(a => st(a) === 'INVALIDATED'), expired: count(a => st(a) === 'EXPIRED'),
    completed: count(a => st(a) === 'COMPLETED'), unverifiable: count(a => st(a) === 'UNVERIFIABLE'), open: count(a => isOpen({ status: st(a) })),
    perDay: [...days.entries()].sort((x, y) => x[0].localeCompare(y[0])),
    confirmationRate: signals.length ? confirmed / signals.length : null,
    simulated: { target, stop, expired: ended.filter(a => st(a) === 'EXPIRED').length, unverifiable: ended.filter(a => st(a) === 'UNVERIFIABLE').length, decided: target + stop }
  };
}

/* ------------------------------------------------------------------ export */

const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; /* spreadsheet formula injection guard */
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export function toCsv(list: readonly Alert[], now: number): string {
  const head = ['alert_id', 'signal_id', 'version', 'origin', 'instrument', 'asset_class', 'direction', 'timeframe', 'alert_type', 'confidence', 'confidence_source', 'status', 'engine_status', 'created_at_utc', 'updated_at_utc', 'expires_at_utc', 'source_engine', 'engine_version', 'data_source', 'entry', 'stop', 'tp1', 'tp2', 'events', 'demo'];
  const iso = (t: number | null) => (t ? new Date(t).toISOString() : '');
  const rows = list.map(a => [a.id, a.signalId, a.version, a.origin, a.instrument, a.assetClass, a.direction, a.timeframe, a.kind, a.confidence, a.confidenceSource, effectiveStatus(a, now), a.engineStatus ?? '', iso(a.createdAt), iso(a.updatedAt), iso(a.expiresAt), a.sourceEngine, a.engineVersion, a.dataSource, a.levels?.entry, a.levels?.stop, a.levels?.tp1, a.levels?.tp2, a.events.map(e => `${new Date(e.at).toISOString()} ${e.type}${e.from !== e.to ? ' ' + (e.from ?? '∅') + '→' + e.to : ''}`).join(' | '), a.demo ? 'SAMPLE' : '']);
  return [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export { reasonText };
