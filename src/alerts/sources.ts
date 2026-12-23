/*
 * Alert sources: pure functions that turn engine output into alerts.
 *
 *  - durableAlert(): a stored server signal and its revisions
 *    (server/lib/snipersignalstore.js) → one alert per signal id.
 *  - observeBrowser(): one scan of the browser Sniper monitor (the existing
 *    multi-timeframe reading of the selected markets) → developing / confirmed /
 *    invalidated / expired alerts, with duplicates refused.
 *  - applyWarnings(): health conditions → one open warning per condition key.
 *
 * Nothing is synthesised: a source that returned no usable reading leaves the
 * alerts as they were (missing data is never a confirmation or an outcome).
 */
import type { Alert, AlertEvent, AssetClass, Category, Direction, Evidence, Levels, Timeframe } from './types.ts';
import { INFORMATIONAL } from './types.ts';
import { expireIfDue, isOpen, kindFor, observe, transition } from './lifecycle.ts';

/* ------------------------------------------------------------------ helpers */

const num = (v: unknown): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const pos = (v: unknown): number | null => { const n = num(v); return n !== null && n > 0 ? n : null; };
const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);

/** Small stable hash (FNV-1a, hex) for ids derived from content. */
export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const TF_MAP: Readonly<Record<string, Timeframe>> = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1d': 'D1', m1: 'M1', m5: 'M5', m15: 'M15', m30: 'M30', h1: 'H1', h4: 'H4', d1: 'D1' };
/** Timeframes named in an engine's timeframe label ("MTF 1m/5m/1h", "M15", "DAILY (index)"). */
export function framesOf(label: string): Timeframe[] {
  const out: Timeframe[] = [];
  const add = (t: Timeframe | undefined) => { if (t && !out.includes(t)) out.push(t); };
  for (const m of String(label || '').toLowerCase().matchAll(/\b(\d{1,2}[mhd]|[mhd]\d{1,2})\b/g)) add(TF_MAP[m[1] ?? '']);
  if (/daily/i.test(label)) add('D1');
  return out;
}

export function emptyAlert(base: Pick<Alert, 'id' | 'origin' | 'category' | 'instrument' | 'createdAt'> & Partial<Alert>): Alert {
  return {
    signalId: null, version: 1, lineage: base.id, assetClass: 'other', direction: null, timeframe: '—', frames: [],
    confidence: null, confidenceSource: null, status: 'NEW', kind: 'NEW_SIGNAL', updatedAt: base.createdAt, expiresAt: null,
    expiryPolicy: 'none', sourceEngine: '', engineVersion: '', dataSource: '', title: '', explanation: '', levels: null, rr: null,
    evidence: { engine: 'health' }, events: [], key: base.id, severity: 'info',
    ...base
  };
}

function created(a: Alert, at: number, explanation: string, by: AlertEvent['by'], revision?: number): Alert {
  const e: AlertEvent = { seq: 1, at, from: null, to: 'NEW', type: 'CREATED', explanation, by, revision };
  return { ...a, status: 'NEW', events: [e], kind: kindFor(a, e) };
}

/* ------------------------------------------------------------------ durable engine */

export interface DurableSignal {
  readonly id: string;
  readonly signal_id?: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly side: 'BUY' | 'SELL';
  readonly strategy?: string;
  readonly source?: string;
  readonly entry?: number;
  readonly stop_loss?: number;
  readonly tp1?: number;
  readonly tp2?: number;
  readonly rr?: number;
  readonly createdAt?: number;
  readonly candleCloseAt?: number;
  readonly expiresAt?: number;
  readonly updatedAt?: number;
  readonly lastEvaluatedAt?: number;
  readonly status: string;
  readonly reason?: string;
  readonly revision: number;
  readonly confidence?: number | null;
  readonly rationale?: string;
  readonly evidence?: Record<string, unknown>;
}

export function validDurable(v: unknown): v is DurableSignal {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  return typeof s.id === 'string' && /^[a-f0-9]{8,64}$/.test(s.id) && typeof s.symbol === 'string' && typeof s.timeframe === 'string'
    && (s.side === 'BUY' || s.side === 'SELL') && typeof s.status === 'string' && Number.isSafeInteger(s.revision);
}

const DURABLE_TERMINAL: Readonly<Record<string, Alert['status']>> = {
  TP2_OBSERVED: 'COMPLETED', INVALIDATED: 'INVALIDATED', EXPIRED: 'EXPIRED', UNVERIFIABLE: 'UNVERIFIABLE', AMBIGUOUS: 'UNVERIFIABLE'
};
const REASON_TEXT: Readonly<Record<string, string>> = {
  STOP_REFERENCE_OBSERVED_NOT_A_FILL: 'A closed candle reached the stop reference (simulated monitoring; not a fill).',
  TARGET_REFERENCE_OBSERVED_NOT_A_FILL: 'A closed candle reached the TP2 reference (simulated monitoring; not a fill or a profit).',
  STOP_AND_TARGET_IN_SAME_BAR: 'Stop and target were both inside one candle; their order cannot be known, so no outcome is inferred.',
  HISTORY_GAP_NO_OUTCOME_INFERRED: 'A gap in candle history; the outcome cannot be verified and none is inferred.',
  SIGNAL_LIFETIME_ENDED_NO_TRADE_OUTCOME_INFERRED: 'The signal lifetime (three candles after the signal candle) ended. No outcome is inferred.',
  LIFETIME_ENDED_NO_TRADE_OUTCOME_INFERRED: 'The signal lifetime (three candles after the signal candle) ended. No outcome is inferred.',
  REVERSED_BY_OPPOSITE_CONFIRMED_SETUP: 'A confirmed setup in the opposite direction formed on a later candle of the same market and timeframe, so this signal was withdrawn. No stop or target touch is claimed.',
  CLOSED_CANDLE_UPDATE: 'Re-evaluated on a newly closed candle.'
};
export const reasonText = (code: string | undefined): string => (code && REASON_TEXT[code]) || (code ? code.replace(/_/g, ' ').toLowerCase() : '');

const fmtUtc = (ms: number | undefined): string => (ms && Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'unknown time');

/**
 * Builds the alert of one durable signal from its revisions (oldest first). When
 * only the latest revision is known, the steps in between are summarised as one
 * event and say so; the detail panel loads the full list.
 */
export function durableAlert(revisions: readonly DurableSignal[], assetClassOf: (sym: string) => AssetClass): Alert {
  const list = [...revisions].sort((a, b) => a.revision - b.revision);
  const first = list[0], last = list[list.length - 1];
  if (!first || !last) throw new Error('durableAlert needs at least one revision');
  const createdAt = num(first.createdAt) ?? num(first.candleCloseAt) ?? 0;
  const strategy = str(first.strategy, 80) || 'durable engine';
  const ev = (last.evidence ?? first.evidence ?? {}) as Record<string, unknown>;
  const readings = (ev.readings && typeof ev.readings === 'object' ? ev.readings : null) as Evidence['readings'];
  const levels: Levels = { entry: pos(first.entry), stop: pos(first.stop_loss), tp1: pos(first.tp1), tp2: pos(first.tp2) };
  let a = emptyAlert({
    id: 'd-' + first.id, origin: 'durable', category: 'signal', instrument: str(first.symbol, 24), createdAt,
    signalId: str(first.signal_id, 80) || first.id, lineage: 'd-' + first.id, assetClass: assetClassOf(first.symbol),
    direction: first.side, timeframe: str(first.timeframe, 12), frames: framesOf(first.timeframe),
    confidence: num(last.confidence) !== null && (num(last.confidence) as number) >= 0 && (num(last.confidence) as number) <= 100 ? num(last.confidence) : null,
    confidenceSource: num(last.confidence) !== null ? strategy : null,
    expiresAt: num(first.expiresAt), expiryPolicy: 'three candles after the signal candle closes (engine rule)',
    sourceEngine: 'Durable server engine (Node, SQLite)', engineVersion: strategy, dataSource: str(first.source, 120) || 'unknown source',
    title: `${first.side} analysis · ${first.symbol} ${first.timeframe}`,
    explanation: str(first.rationale, 400) || 'Closed-candle breakout setup recorded by the durable engine.',
    levels, rr: num(first.rr),
    evidence: {
      engine: 'durable', trend: str(ev.trend, 24) || null, biasScore: num(ev.biasScore), breakoutConfirmed: ev.breakoutConfirmed === true,
      closedCandles: num(ev.closedCandles), readings: readings ?? null, news: str(ev.news, 40) || null, spread: str(ev.spread, 40) || null,
      observedAt: num(first.candleCloseAt), notice: str(ev.notice, 300) || null
    },
    key: 'd-' + first.id, severity: 'info', engineStatus: last.status, engineReason: last.reason
  });
  a = created(a, createdAt, `Recorded by ${strategy} at the ${fmtUtc(first.candleCloseAt)} candle close: ${first.side} ${first.symbol} ${first.timeframe}, source ${a.dataSource}.`, 'engine', first.revision);
  a = transition(a, { to: 'CONFIRMED', at: createdAt, by: 'engine', revision: first.revision, explanation: 'The engine stores a signal only once its rule is met.', confirmation: 'closed-candle breakout beyond the previous candle, trend in the same direction, EMA/MACD/RSI confluence (engine rule)' });
  const partialHistory = first.revision > 1;
  let prev = 'ACTIVE';
  const steps = list.filter(r => !(r.revision === 1 && r.status === 'ACTIVE'));
  for (const r of steps) {
    if (r.status === prev) continue;
    a = stepDurable(a, r, partialHistory && r === steps[0]);
    prev = r.status;
  }
  return { ...a, updatedAt: Math.max(a.updatedAt, num(last.updatedAt) ?? 0), engineStatus: last.status, engineReason: last.reason };
}

/** Applies one durable revision whose status differs from the previous one. */
function stepDurable(a: Alert, r: DurableSignal, partialNote: boolean): Alert {
  const levels: Levels = a.levels ?? { entry: null, stop: null, tp1: null, tp2: null };
  const createdAt = a.createdAt;
  const at = num(r.updatedAt) ?? num(r.lastEvaluatedAt) ?? createdAt;
  const partial = partialNote ? ' (earlier revisions not loaded; open the alert for its full history)' : '';
  if (r.status === 'TP1_OBSERVED') {
    return observe(a, 'TARGET_REACHED', at, 'A closed candle reached the TP1 reference (simulated monitoring; not a fill).' + partial, 'engine', { revision: r.revision, level: levels.tp1 !== null ? { name: 'TP1', value: levels.tp1, price: null } : undefined });
  }
  const to = DURABLE_TERMINAL[r.status];
  if (!to) return a;
  if (r.status === 'INVALIDATED' && levels.stop !== null && (!r.reason || r.reason === 'STOP_REFERENCE_OBSERVED_NOT_A_FILL')) a = observe(a, 'STOP_REACHED', at, 'A closed candle reached the stop reference (simulated monitoring; not a fill).', 'engine', { revision: r.revision, level: { name: 'Stop', value: levels.stop, price: null } });
  if (r.status === 'TP2_OBSERVED' && levels.tp2 !== null) a = observe(a, 'TARGET_REACHED', at, 'A closed candle reached the TP2 reference (simulated monitoring; not a fill).', 'engine', { revision: r.revision, level: { name: 'TP2', value: levels.tp2, price: null } });
  try {
    return transition(a, { to, at, by: 'engine', revision: r.revision, explanation: (reasonText(r.reason) || 'Engine status ' + r.status + '.') + partial, effectiveAt: to === 'EXPIRED' ? num(r.expiresAt) ?? undefined : undefined });
  } catch {
    return observe(a, 'UNVERIFIABLE', at, `Engine reported ${r.status} after ${a.status}; recorded as reported.`, 'engine', { revision: r.revision });
  }
}

/**
 * Advances an existing durable alert with a newer revision of its signal
 * (stream update). An older or equal revision changes nothing.
 */
export function advanceDurable(prev: Alert, s: DurableSignal): Alert {
  const lastRev = prev.events.reduce((m, e) => Math.max(m, e.revision ?? 0), 0);
  if (s.revision <= lastRev) return prev;
  const engineWas = prev.engineStatus === 'TP1_OBSERVED' ? 'TP1_OBSERVED' : prev.engineStatus ?? 'ACTIVE';
  const next = s.status === engineWas ? prev : stepDurable(prev, s, false);
  const conf = num(s.confidence);
  return { ...next, updatedAt: Math.max(next.updatedAt, num(s.updatedAt) ?? 0), engineStatus: s.status, engineReason: s.reason,
    confidence: conf !== null && conf >= 0 && conf <= 100 ? conf : next.confidence };
}

/* ------------------------------------------------------------------ browser Sniper monitor */

export interface BrowserReading {
  readonly symbol: string;
  readonly signal?: string;
  readonly confidence?: number | null;
  readonly entry?: number | null;
  readonly stop_loss?: number | null;
  readonly tp1?: number | null;
  readonly tp2?: number | null;
  readonly tf?: string;
  readonly data_source?: string;
  readonly source?: string;
  readonly price?: number | null;
  readonly ts?: number;
  readonly generatedAtMs?: number;
  readonly error?: string;
  readonly votes?: string;
  readonly wait_reason?: string | null;
  readonly rrr?: number | null;
}

export interface BrowserContext {
  readonly now: number;
  readonly watched: ReadonlySet<string>;
  /** Symbols whose reading met the Sniper filters this scan (same predicate the legacy monitor alerts on). */
  readonly qualified: ReadonlySet<string>;
  readonly minConfidence: number;
  readonly assetClassOf: (sym: string) => AssetClass;
}

/** A browser setup stays current while fresh readings confirm it; it expires this long after the last one. */
export const BROWSER_TTL_MS = 5 * 60_000;
export const BROWSER_EXPIRY_POLICY = 'renewed by each fresh reading of the same setup; ends 5 minutes after the last one';
const sourceRoot = (r: BrowserReading): string => str(r.data_source || r.source, 160).split(' · ')[0] || 'unknown source';
const isDaily = (r: BrowserReading): boolean => /daily/i.test(String(r.tf || '')) || /^yahoo/i.test(sourceRoot(r));

export interface ObserveResult {
  readonly alerts: Alert[];
  /** [alertId, event seq] of every event appended by this scan. */
  readonly appended: Array<readonly [string, number]>;
  readonly duplicatesPrevented: number;
  readonly unavailable: number;
}

function rrOf(r: BrowserReading): boolean | null {
  const e = pos(r.entry), s = pos(r.stop_loss), t = pos(r.tp1);
  if (e === null || s === null || t === null || e === s) return null;
  return Math.abs(t - e) / Math.abs(e - s) >= 1;
}

function browserEvidence(r: BrowserReading, ctx: BrowserContext, met: boolean): Evidence {
  return { engine: 'browser', votes: str(r.votes, 160) || null, waitReason: str(r.wait_reason, 80) || null, observedAt: num(r.generatedAtMs) ?? num(r.ts) ?? ctx.now, filter: { minConfidence: ctx.minConfidence, rrOk: rrOf(r), met } };
}

function newBrowserAlert(r: BrowserReading, side: Direction, ctx: BrowserContext, version: number, qualified: boolean): Alert {
  const src = sourceRoot(r), tf = str(r.tf, 40) || '—', lineage = ['b', r.symbol, side, tf, src].join('|');
  const at = ctx.now, conf = num(r.confidence);
  let a = emptyAlert({
    id: 'b-' + hash(lineage + '|' + at), origin: 'browser', category: qualified ? 'signal' : 'setup', instrument: r.symbol, createdAt: at,
    signalId: 'b-' + hash(lineage), version, lineage, assetClass: ctx.assetClassOf(r.symbol), direction: side, timeframe: tf, frames: framesOf(tf),
    confidence: conf !== null && conf >= 0 && conf <= 100 ? conf : null,
    confidenceSource: conf !== null ? 'Browser Sniper scan score (deterministic confluence; not a probability)' : null,
    expiresAt: at + BROWSER_TTL_MS, expiryPolicy: BROWSER_EXPIRY_POLICY,
    sourceEngine: 'Browser Sniper monitor (multi-timeframe scan)', engineVersion: 'sniper-monitor scan · ' + (str(r.tf, 40) || 'timeframe not stated'),
    dataSource: str(r.data_source || r.source, 200) || 'unknown source',
    title: `${side} analysis · ${r.symbol}`,
    explanation: qualified
      ? `The scan reads ${side} at ${conf ?? '—'}% and meets your Sniper filters (confidence ≥ ${ctx.minConfidence}%, reward:risk ≥ 1 where levels exist).`
      : `The scan reads ${side} at ${conf ?? '—'}%, below your Sniper confirmation filters (confidence ≥ ${ctx.minConfidence}%${rrOf(r) === false ? ', reward:risk ≥ 1' : ''}).`,
    levels: { entry: pos(r.entry), stop: pos(r.stop_loss), tp1: pos(r.tp1), tp2: pos(r.tp2) }, rr: num(r.rrr),
    evidence: browserEvidence(r, ctx, qualified), key: lineage, severity: 'info'
  });
  a = created(a, at, `Recorded from the browser Sniper monitor: ${side} ${r.symbol} (${tf}), source ${src}.`, 'engine');
  a = transition(a, { to: 'DEVELOPING', at, by: 'engine', explanation: 'Directional reading; not yet confirmed by the Sniper filters.' });
  if (qualified) a = transition(a, { to: 'CONFIRMED', at, by: 'engine', explanation: 'Reading met the Sniper filters.', confirmation: `scan confidence ${conf ?? '—'}% ≥ ${ctx.minConfidence}% and reward:risk ≥ 1 (Sniper filter)` });
  return a;
}

/**
 * Applies one browser monitor scan. One open browser alert per market; repeated
 * scans of the same setup only renew it (a refused duplicate is counted).
 */
export function observeBrowser(ledger: readonly Alert[], readings: readonly BrowserReading[], ctx: BrowserContext): ObserveResult {
  const alerts = ledger.map(a => a);
  const appended: Array<readonly [string, number]> = [];
  let duplicatesPrevented = 0, unavailable = 0;
  const put = (before: Alert | null, after: Alert) => {
    const i = before ? alerts.findIndex(x => x.id === before.id) : -1;
    if (i >= 0) alerts[i] = after; else alerts.unshift(after);
    const known = before ? before.events.length : 0;
    for (const e of after.events.slice(known)) appended.push([after.id, e.seq]);
  };
  const versionOf = (lineage: string) => alerts.filter(a => a.lineage === lineage).reduce((m, a) => Math.max(m, a.version), 0) + 1;
  for (const r of readings) {
    if (!r || typeof r.symbol !== 'string' || !ctx.watched.has(r.symbol)) continue;
    const open = alerts.find(a => a.origin === 'browser' && a.instrument === r.symbol && isOpen(a)) ?? null;
    if (r.error) { unavailable++; continue; } /* no reading: nothing changes */
    const side = r.signal === 'BUY' || r.signal === 'SELL' ? r.signal : null;
    const qualified = side !== null && ctx.qualified.has(r.symbol);
    const at = ctx.now;
    if (open && open.expiresAt !== null && at >= open.expiresAt) { put(open, expireIfDue(open, at)); }
    const current = alerts.find(a => a.origin === 'browser' && a.instrument === r.symbol && isOpen(a)) ?? null;
    if (!side) {
      if (current) {
        const next = current.status === 'CONFIRMED'
          ? transition(current, { to: 'INVALIDATED', at, by: 'engine', explanation: 'The scan returned to WAIT; the setup was withdrawn. No stop or target touch was confirmed.' })
          : transition(current, { to: 'WAITING', at, by: 'engine', explanation: 'The scan returned to WAIT before the setup was confirmed.' });
        put(current, next);
      }
      continue;
    }
    const lineage = ['b', r.symbol, side, str(r.tf, 40) || '—', sourceRoot(r)].join('|');
    if (current && current.lineage !== lineage) {
      /* Direction, timeframe or source changed: a materially different setup gets a new alert. */
      const why = current.direction !== side ? `Direction changed to ${side}.` : 'Timeframe or data source changed.';
      put(current, current.status === 'CONFIRMED'
        ? transition(current, { to: 'INVALIDATED', at, by: 'engine', type: 'SUPERSEDED', explanation: why + ' Superseded by a new alert.' })
        : transition(current, { to: 'WAITING', at, by: 'engine', type: 'SUPERSEDED', explanation: why + ' Superseded by a new alert.' }));
      put(null, newBrowserAlert(r, side, ctx, versionOf(lineage), qualified));
      continue;
    }
    if (!current) { put(null, newBrowserAlert(r, side, ctx, versionOf(lineage), qualified)); continue; }
    /* Same setup as the open alert. */
    duplicatesPrevented++;
    let next: Alert = { ...current, expiresAt: at + BROWSER_TTL_MS, evidence: browserEvidence(r, ctx, qualified), confidence: num(r.confidence) ?? current.confidence };
    if (current.status === 'DEVELOPING' && qualified) {
      next = { ...transition(next, { to: 'CONFIRMED', at, by: 'engine', explanation: 'Reading met the Sniper filters.', confirmation: `scan confidence ${num(r.confidence) ?? '—'}% ≥ ${ctx.minConfidence}% and reward:risk ≥ 1 (Sniper filter)` }), category: 'signal', levels: { entry: pos(r.entry), stop: pos(r.stop_loss), tp1: pos(r.tp1), tp2: pos(r.tp2) } };
    } else if (current.status === 'CONFIRMED' && !qualified) {
      next = transition(next, { to: 'INVALIDATED', at, by: 'engine', explanation: 'The setup no longer meets your Sniper filters; withdrawn. No stop or target touch was confirmed.' });
    } else if (current.status === 'DEVELOPING') {
      next = { ...next, levels: { entry: pos(r.entry), stop: pos(r.stop_loss), tp1: pos(r.tp1), tp2: pos(r.tp2) } };
    }
    /* Price references of a confirmed setup (fixed at confirmation). Daily context has no intraday touches. */
    const price = pos(r.price), L = next.levels;
    if (next.status === 'CONFIRMED' && price !== null && L && !isDaily(r)) {
      const buy = next.direction === 'BUY';
      const hit = (lvl: number | null, above: boolean) => lvl !== null && (above ? price >= lvl : price <= lvl);
      if (hit(L.stop, !buy)) {
        next = observe(next, 'STOP_REACHED', at, `Price ${price} reached the stop reference ${L.stop} (simulated monitoring; no position exists or was closed).`, 'engine', { level: { name: 'Stop', value: L.stop as number, price } });
        next = transition(next, { to: 'INVALIDATED', at, by: 'engine', explanation: 'Stop reference reached — invalidation condition of this setup.' });
      } else if (hit(L.tp2, buy)) {
        if (!next.events.some(e => e.type === 'TARGET_REACHED' && e.level?.name === 'TP1') && L.tp1 !== null) next = observe(next, 'TARGET_REACHED', at, `Price ${price} passed the TP1 reference ${L.tp1} (simulated).`, 'engine', { level: { name: 'TP1', value: L.tp1, price } });
        next = observe(next, 'TARGET_REACHED', at, `Price ${price} reached the TP2 / exit reference ${L.tp2} (simulated monitoring; not a fill or a profit).`, 'engine', { level: { name: 'TP2', value: L.tp2 as number, price } });
        next = transition(next, { to: 'COMPLETED', at, by: 'engine', explanation: 'Final target reference reached in simulated monitoring.' });
      } else if (hit(L.tp1, buy) && !next.events.some(e => e.type === 'TARGET_REACHED')) {
        next = observe(next, 'TARGET_REACHED', at, `Price ${price} reached the TP1 reference ${L.tp1} (simulated monitoring; not a fill).`, 'engine', { level: { name: 'TP1', value: L.tp1 as number, price } });
      }
    }
    put(current, next);
  }
  return { alerts, appended, duplicatesPrevented, unavailable };
}

/* ------------------------------------------------------------------ health warnings */

export interface WarningCondition {
  readonly key: string;
  readonly category: Extract<Category, 'system' | 'data' | 'broker' | 'news' | 'volatility'>;
  readonly active: boolean;
  readonly title: string;
  readonly detail: string;
  readonly source: string;
  readonly severity: Alert['severity'];
  readonly instrument?: string | undefined;
  readonly assetClass?: AssetClass | undefined;
  /** When the source observed the condition (e.g. the calendar read). */
  readonly observedAt?: number | null | undefined;
}

/** Raises a warning when its condition appears and resolves it when it clears; one open warning per key. */
export function applyWarnings(ledger: readonly Alert[], conditions: readonly WarningCondition[], now: number): ObserveResult {
  const alerts = ledger.map(a => a);
  const appended: Array<readonly [string, number]> = [];
  let duplicatesPrevented = 0;
  for (const c of conditions) {
    const i = alerts.findIndex(a => a.origin === 'system' && a.key === c.key && a.status === 'ACTIVE');
    const open = i >= 0 ? alerts[i] ?? null : null;
    if (c.active && open) { duplicatesPrevented++; if (open.explanation !== c.detail) alerts[i] = { ...open, explanation: c.detail, updatedAt: now }; continue; }
    if (!c.active && open) {
      const next = transition(open, { to: 'RESOLVED', at: now, by: 'centre', explanation: 'Condition cleared: ' + c.detail });
      alerts[i] = next; appended.push([next.id, next.events.length]);
      continue;
    }
    if (!c.active) continue;
    let a = emptyAlert({
      id: 'w-' + hash(c.key + '|' + now), origin: 'system', category: c.category, instrument: c.instrument ?? 'System', createdAt: now,
      assetClass: c.assetClass ?? 'other', direction: null, timeframe: '—', expiryPolicy: 'open while the condition is present',
      sourceEngine: 'Alert centre health check', engineVersion: 'health-v1', dataSource: c.source, title: c.title, explanation: c.detail,
      evidence: { engine: 'health', observedAt: c.observedAt ?? now, notice: INFORMATIONAL }, key: c.key, severity: c.severity, lineage: c.key
    });
    const raised: AlertEvent = { seq: 1, at: now, from: null, to: 'ACTIVE', type: 'RAISED', explanation: c.title + ' — ' + c.detail + ' (source: ' + c.source + ')', by: 'centre' };
    a = { ...a, status: 'ACTIVE', events: [raised], kind: kindFor(a, raised) };
    alerts.unshift(a); appended.push([a.id, 1]);
  }
  return { alerts, appended, duplicatesPrevented, unavailable: 0 };
}
