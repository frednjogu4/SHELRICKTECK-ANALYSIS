/*
 * Pure derivations for the Sniper Command Centre workspaces.
 *
 * Every value here is traced to fields the existing authoritative services
 * already return (scanner rows, central-engine decisions, per-timeframe
 * evidence, quotes). Nothing is estimated, interpolated, or invented:
 * missing inputs stay null and render as unavailable in the UI.
 *
 * `rowStatus` lives here (re-exported by ui.tsx for main.js) so the pure
 * helpers and the UI share exactly one status derivation.
 */
import type { CommandRow } from './scanner.ts';
import { marketStatus } from '../../server/lib/markethours.js';

export function rowStatus(r: CommandRow, now: number): string {
  if (r.state === 'SCANNING' || r.state === 'QUEUED') return r.state;
  if (r.state === 'FAILED') return 'PROVIDER ERROR';
  const d = r.decision;
  if (d?.essentialMissing) {
    const ev = r.evidence[0];
    if (ev?.status === 'STALE' || d.dataQuality === 'STALE') return 'STALE';
    const detail = `${ev?.detail ?? ''} ${d.essentialMissing}`.toLowerCase();
    if (/intraday|unknown_symbol|not served|no provider|unsupported/.test(detail)) return 'UNSUPPORTED';
    if (/timed out|timeout|feed unavailable|did not return/.test(detail)) return 'PROVIDER ERROR';
    return 'DATA UNAVAILABLE';
  }
  if (!d) return 'DATA UNAVAILABLE';
  if (d.expiresAt && now > d.expiresAt) return 'EXPIRED';
  return d.direction;
}

export const rowPrice = (r: CommandRow): number | null => (r.quote.state === 'LIVE' ? r.quote.price : null);

const isSignal = (s: string): boolean => s === 'BUY' || s === 'SELL' || s === 'WAIT';

export interface OverviewCounts {
  readonly total: number;
  readonly buy: number;
  readonly sell: number;
  readonly wait: number;
  readonly confirmed: number;
  readonly unconfirmed: number;
  readonly liveQuotes: number;
  readonly freshDecisions: number;
  readonly unavailable: number;
}

/** BUY/SELL/WAIT split, confirmed vs unconfirmed, quote and decision freshness. */
export function overviewCounts(rows: readonly CommandRow[], now: number): OverviewCounts {
  let buy = 0, sell = 0, wait = 0, liveQuotes = 0, freshDecisions = 0, unavailable = 0;
  for (const r of rows) {
    const s = rowStatus(r, now);
    if (s === 'BUY') buy++;
    else if (s === 'SELL') sell++;
    else if (s === 'WAIT') wait++;
    else unavailable++;
    if (r.quote.state === 'LIVE') liveQuotes++;
    if (r.decision?.fresh) freshDecisions++;
  }
  return {
    total: rows.length, buy, sell, wait,
    confirmed: buy + sell, unconfirmed: wait,
    liveQuotes, freshDecisions, unavailable,
  };
}

export interface MarketOverviewRow {
  readonly display: string;
  readonly category: string;
  readonly price: number | null;
  readonly trend: string | null;
  readonly fastEma: number | null;
  readonly slowEma: number | null;
  readonly rsi: number | null;
  readonly macdHist: number | null;
  readonly signal: string;
  readonly confidence: number | null;
  readonly dataStatus: string;
  readonly sessionLabel: string;
  readonly sessionDetail: string;
}


/* Command-market categories (manual store) -> markethours category codes.
   Indices honestly report UNKNOWN (session not verified without a broker tick);
   unmapped categories stay UNKNOWN too. */
const SESSION_CODES: Readonly<Record<string, string>> = {
  Forex: 'forex', Metals: 'commodities', Commodities: 'commodities', Indices: 'indices', Crypto: 'crypto',
};

export function sessionOf(category: string, now: number): { readonly label: string; readonly detail: string } {
  const code = SESSION_CODES[category];
  if (!code) return { label: 'UNKNOWN', detail: 'schedule unknown · verify with broker' };
  const st = marketStatus({ c: code }, now);
  return { label: st.label, detail: st.detail };
}

export type CommandSort = 'instrument' | 'signal' | 'confidence' | 'rr';

const signalRank = (s: string): number => (s === 'BUY' ? 0 : s === 'SELL' ? 1 : s === 'WAIT' ? 2 : 3);
const descNullsLast = (a: number | null | undefined, b: number | null | undefined): number =>
  a == null && b == null ? 0 : a == null ? 1 : b == null ? -1 : b - a;

/** Scanner row ordering. Pure; never mutates the input array; missing values sort last. */
export function sortCommandRows(rows: readonly CommandRow[], now: number, sort: CommandSort): CommandRow[] {
  const out = [...rows];
  const byInstrument = (a: CommandRow, b: CommandRow): number => a.market.display.localeCompare(b.market.display);
  switch (sort) {
    case 'signal':
      out.sort((a, b) => (signalRank(rowStatus(a, now)) - signalRank(rowStatus(b, now))) || byInstrument(a, b));
      break;
    case 'confidence':
      out.sort((a, b) => descNullsLast(a.decision?.confidence ?? null, b.decision?.confidence ?? null) || byInstrument(a, b));
      break;
    case 'rr':
      out.sort((a, b) => descNullsLast(a.decision?.rr ?? null, b.decision?.rr ?? null) || byInstrument(a, b));
      break;
    default:
      out.sort(byInstrument);
  }
  return out;
}

/** One row of the Command Overview market table (§3 columns), from existing fields only. */
export function marketOverviewRows(rows: readonly CommandRow[], now: number): MarketOverviewRow[] {
  return rows.map((r) => {
    const d = r.decision;
    const frame = d ? r.evidence.find((e) => String(e.tf) === String(d.tf)) : undefined;
    const session = sessionOf(r.market.category, now);
    return {
      display: r.market.display,
      category: r.market.category,
      price: rowPrice(r),
      trend: d?.trend?.state ?? null,
      fastEma: d?.trend?.fastEma ?? null,
      slowEma: d?.trend?.slowEma ?? null,
      rsi: frame?.rsi ?? null,
      macdHist: frame?.macdHist ?? null,
      signal: rowStatus(r, now),
      confidence: d?.confidence ?? null,
      dataStatus: d ? (d.fresh ? 'FRESH' : 'STALE') : 'UNAVAILABLE',
      sessionLabel: session.label,
      sessionDetail: session.detail,
    };
  });
}

export interface SentimentGroup {
  readonly category: string;
  readonly buy: number;
  readonly sell: number;
  readonly wait: number;
  readonly unavailable: number;
  readonly total: number;
  /** Derived lean from current scanner directions only; never a market prediction. */
  readonly lean: string;
}

/** Direction mix per instrument category, from current scanner rows. */
export function sentimentGroups(rows: readonly CommandRow[], now: number): SentimentGroup[] {
  const groups = new Map<string, { buy: number; sell: number; wait: number; unavailable: number }>();
  for (const r of rows) {
    const g = groups.get(r.market.category) ?? { buy: 0, sell: 0, wait: 0, unavailable: 0 };
    const s = rowStatus(r, now);
    if (s === 'BUY') g.buy++;
    else if (s === 'SELL') g.sell++;
    else if (s === 'WAIT') g.wait++;
    else g.unavailable++;
    groups.set(r.market.category, g);
  }
  return [...groups.entries()]
    .map(([category, g]) => ({
      category, ...g,
      total: g.buy + g.sell + g.wait + g.unavailable,
      lean: g.buy === 0 && g.sell === 0 ? 'NO SIGNAL' : g.buy > g.sell ? 'BUY-LEANING SCAN' : g.sell > g.buy ? 'SELL-LEANING SCAN' : 'MIXED',
    }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

export interface StrengthRow {
  readonly display: string;
  readonly direction: string;
  readonly score: number | null;
  readonly confidence: number | null;
  readonly dataQuality: string | null;
}

/** Central-engine signal strength per instrument (score/confidence as returned; not a probability). */
export function strengthRows(rows: readonly CommandRow[], now: number): StrengthRow[] {
  return rows
    .filter((r) => r.decision)
    .map((r) => ({
      display: r.market.display,
      direction: rowStatus(r, now),
      score: r.decision?.score ?? null,
      confidence: r.decision?.confidence ?? null,
      dataQuality: r.decision?.dataQuality ?? null,
    }))
    .sort((a, b) => Math.abs(b.score ?? 0) - Math.abs(a.score ?? 0));
}

export interface CrossoverRow {
  readonly display: string;
  readonly state: string | null;
  readonly fastEma: number | null;
  readonly slowEma: number | null;
  readonly crossoverKind: string | null;
  readonly crossoverAgeBars: number | null;
  readonly strength: number | null;
  readonly note: string | null;
}

/** Engine MA-crossover trend read per instrument (existing TrendRead fields). */
export function crossoverRows(rows: readonly CommandRow[]): CrossoverRow[] {
  return rows.map((r) => ({
    display: r.market.display,
    state: r.decision?.trend?.state ?? null,
    fastEma: r.decision?.trend?.fastEma ?? null,
    slowEma: r.decision?.trend?.slowEma ?? null,
    crossoverKind: r.decision?.trend?.crossoverKind ?? null,
    crossoverAgeBars: r.decision?.trend?.crossoverAgeBars ?? null,
    strength: r.decision?.trend?.strength ?? null,
    note: r.decision?.trend?.note ?? null,
  }));
}

export interface ExpiryRow {
  readonly display: string;
  readonly direction: string;
  readonly expiresAt: number | null;
  readonly msLeft: number | null;
  readonly fresh: boolean;
  readonly generatedAt: number | null;
}

/** Signal validity windows from decision timestamps, soonest expiry first. */
export function expiryRows(rows: readonly CommandRow[], now: number): ExpiryRow[] {
  return rows
    .filter((r) => r.decision)
    .map((r) => ({
      display: r.market.display,
      direction: rowStatus(r, now),
      expiresAt: r.decision?.expiresAt ?? null,
      msLeft: r.decision?.expiresAt ? r.decision.expiresAt - now : null,
      fresh: !!r.decision?.fresh,
      generatedAt: r.decision?.at ?? null,
    }))
    .sort((a, b) => (a.expiresAt ?? Number.MAX_SAFE_INTEGER) - (b.expiresAt ?? Number.MAX_SAFE_INTEGER));
}

export interface AlertRow {
  readonly display: string;
  readonly kind: string;
  readonly detail: string;
  readonly at: number | null;
}

/** Surveillance lines derived from current row states only (no invented thresholds). */
export function movementRows(rows: readonly CommandRow[], now: number): AlertRow[] {
  const out: AlertRow[] = [];
  for (const r of rows) {
    const s = rowStatus(r, now);
    if (s === 'PROVIDER ERROR') out.push({ display: r.market.display, kind: 'PROVIDER ERROR', detail: r.error || 'Analysis request failed', at: r.at });
    else if (s === 'STALE') out.push({ display: r.market.display, kind: 'STALE DATA', detail: 'Latest reading is stale; withheld from signals', at: r.at });
    else if (s === 'EXPIRED') out.push({ display: r.market.display, kind: 'SIGNAL EXPIRED', detail: 'Validity window passed without a newer reading', at: r.decision?.expiresAt ?? r.at });
    if (r.quote.state !== 'LIVE') {
      out.push({ display: r.market.display, kind: 'QUOTE ' + r.quote.state, detail: r.quote.source || 'No current verified quote', at: r.quote.at });
    }
  }
  return out;
}

/** Lifecycle lines per instrument with a decision (generated / invalidated / expiring). */
export function notificationRows(rows: readonly CommandRow[], now: number): AlertRow[] {
  const out: AlertRow[] = [];
  for (const r of rows) {
    const d = r.decision;
    if (!d) continue;
    const s = rowStatus(r, now);
    if (s === 'EXPIRED') out.push({ display: r.market.display, kind: 'INVALIDATED — EXPIRED', detail: 'Next-timeframe close passed; awaiting a fresh reading', at: d.expiresAt });
    else if (d.essentialMissing) out.push({ display: r.market.display, kind: 'INVALIDATED — INCOMPLETE', detail: d.essentialMissing, at: d.at });
    else if (isSignal(s)) out.push({ display: r.market.display, kind: 'SIGNAL ' + s, detail: d.reasons[0] ?? 'Validation rules passed', at: d.at });
    else if (s === 'WAIT') out.push({ display: r.market.display, kind: 'WAIT', detail: d.reasons[0] ?? 'Conditions not confirmed', at: d.at });
  }
  const seen = new Set<string>();
  return out.filter(a => { const k = `${a.display}|${a.kind}|${a.at ?? ''}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

export interface ModelAggregate {
  readonly id: string;
  readonly name: string;
  readonly bullish: number;
  readonly bearish: number;
  readonly neutral: number;
  readonly unavailable: number;
}

/** Current-scan model vote aggregate (strategy research view over live decisions). */
export function researchAggregate(rows: readonly CommandRow[]): ModelAggregate[] {
  type MutableAggregate = { id: string; name: string; bullish: number; bearish: number; neutral: number; unavailable: number };
  const byId = new Map<string, MutableAggregate>();
  for (const r of rows) {
    for (const m of r.decision?.models ?? []) {
      const g: MutableAggregate = byId.get(m.id) ?? { id: m.id, name: m.name, bullish: 0, bearish: 0, neutral: 0, unavailable: 0 };
      if (!m.available) g.unavailable++;
      else if (m.vote === 'BULLISH') g.bullish++;
      else if (m.vote === 'BEARISH') g.bearish++;
      else g.neutral++;
      byId.set(m.id, g);
    }
  }
  return [...byId.values()];
}
