/*
 * Sniper Entry multi-market scanner — pure state (owner correction, 21 Dec 2026).
 *
 * Everything here is deterministic and DOM-free so it can be tested directly:
 *   - watchlists and scanner / risk settings, persisted in localStorage (they survive a browser refresh);
 *   - the DEMO order basket gate: each selected signal is checked on its own AND cumulatively against the
 *     owner's limits (concurrent positions, per instrument, per session, selected signals, aggregate risk,
 *     margin exposure, daily / weekly loss). The count can never bypass the risk controls;
 *   - idempotency keys (one order per signal); rejected / cancelled orders never count as active;
 *   - signal performance tracking resolved from later closed candles only (no invented outcomes).
 *
 * The bridge remains the authority: it re-checks every order (protection, 0.10-lot cap, owner risk per
 * trade, daily loss stop, DEMO position limit, one per market, combined risk). These client gates can only
 * be stricter than the bridge, never looser.
 */
import type { Decision } from './engine.ts';
import type { SelectableTf } from './decision.ts';
import { DEFAULT_MIN_RR, MIN_RR_RANGE, SELECTABLE_TFS } from './decision.ts';

export const SCAN_KEY = 'sniperScan.v1';
export const PERF_KEY = 'sniperScan.perf.v1';
export const ORDERS_KEY = 'sniperScan.orders.v1';
/** Owner's default market list (spec §6). Display names of the execution catalogue (src/manual/store.ts MARKETS). */
export const DEFAULT_MARKETS = ['EURUSD', 'GBPUSD', 'USDJPY', 'GBPJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'NZDUSD', 'XAUUSD', 'XAGUSD', 'US30', 'NAS100', 'US500', 'GER40', 'UK100', 'USOIL', 'UKOIL', 'BTCUSD', 'ETHUSD'] as const; /* the full required universe; saved prefs still win */

export interface RiskSettings {
  /** Starting DEMO capital: the reference for performance returns. Order sizing always uses the broker's equity. */
  readonly startingCapital: number;
  /** Risk per position, % of equity at the stop (the bridge caps it at the owner-set limit). */
  readonly riskPct: number;
  readonly maxDailyLossPct: number;
  readonly maxWeeklyLossPct: number;
  readonly maxConcurrent: number;
  readonly maxPerInstrument: number;
  readonly maxPerSession: number;
  readonly maxSelected: number;
  /** Sum of risk at the stops (open + new), % of equity. */
  readonly maxAggregateRiskPct: number;
  /** Used margin after the new orders, % of equity. */
  readonly maxExposurePct: number;
}
export const DEFAULT_RISK: RiskSettings = {
  startingCapital: 10000, riskPct: 0.25, maxDailyLossPct: 1, maxWeeklyLossPct: 3, maxConcurrent: 3, maxPerInstrument: 1, maxPerSession: 6,
  maxSelected: 3, maxAggregateRiskPct: 1, maxExposurePct: 30
};
export const RISK_BOUNDS: Readonly<Record<keyof RiskSettings, readonly [number, number]>> = {
  startingCapital: [100, 10_000_000], riskPct: [0.01, 5], maxDailyLossPct: [0.1, 80], maxWeeklyLossPct: [0.1, 80], maxConcurrent: [1, 10],
  maxPerInstrument: [1, 1], maxPerSession: [1, 50], maxSelected: [1, 10], maxAggregateRiskPct: [0.01, 20], maxExposurePct: [1, 100]
};
const INTEGER_KEYS: readonly (keyof RiskSettings)[] = ['maxConcurrent', 'maxPerInstrument', 'maxPerSession', 'maxSelected'];

export interface Watchlist { readonly name: string; readonly markets: readonly string[] }
export interface ScanPrefs {
  readonly selected: readonly string[];
  readonly tf: SelectableTf;
  readonly minRR: number;
  /** Optional maximum spread in points (null = no configured ceiling; freshness still applies). */
  readonly maxSpreadPoints: number | null;
  readonly watchlists: readonly Watchlist[];
  readonly risk: RiskSettings;
}
export const DEFAULT_PREFS: ScanPrefs = { selected: [...DEFAULT_MARKETS], tf: 'M15', minRR: DEFAULT_MIN_RR, maxSpreadPoints: null, watchlists: [], risk: DEFAULT_RISK };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate one risk field; returns the value or an exact reason. */
export function checkRiskField(key: keyof RiskSettings, raw: unknown): { ok: true; value: number } | { ok: false; reason: string } {
  const v = typeof raw === 'string' ? Number(raw.trim()) : raw;
  const [lo, hi] = RISK_BOUNDS[key];
  if (!fin(v)) return { ok: false, reason: 'Enter a number.' };
  if (INTEGER_KEYS.includes(key) && !Number.isInteger(v)) return { ok: false, reason: 'Enter a whole number.' };
  if (v < lo || v > hi) return { ok: false, reason: lo === hi ? 'Fixed at ' + lo + ' (one position per market).' : 'Allowed range ' + lo + '–' + hi + '.' };
  return { ok: true, value: v };
}

export function sanitizePrefs(raw: unknown, known: readonly string[]): ScanPrefs {
  const r = isObj(raw) ? raw : {};
  const okMarket = (m: unknown): m is string => typeof m === 'string' && known.includes(m);
  const uniq = (a: readonly string[]) => [...new Set(a)];
  const selected = Array.isArray(r.selected) ? uniq(r.selected.filter(okMarket)) : [...DEFAULT_PREFS.selected];
  const tf = typeof r.tf === 'string' && (SELECTABLE_TFS as readonly string[]).includes(r.tf) ? r.tf as SelectableTf : DEFAULT_PREFS.tf;
  const minRR = fin(r.minRR) && r.minRR >= MIN_RR_RANGE[0] && r.minRR <= MIN_RR_RANGE[1] ? r.minRR : DEFAULT_MIN_RR;
  const maxSpreadPoints = fin(r.maxSpreadPoints) && r.maxSpreadPoints > 0 && r.maxSpreadPoints <= 10000 ? r.maxSpreadPoints : null;
  const watchlists = Array.isArray(r.watchlists) ? r.watchlists.filter(isObj).map(w => ({ name: String(w.name ?? '').trim().slice(0, 32), markets: Array.isArray(w.markets) ? uniq(w.markets.filter(okMarket)) : [] }))
    .filter(w => w.name && w.markets.length).slice(0, 20) : [];
  const rr = isObj(r.risk) ? r.risk : {};
  const risk = Object.fromEntries((Object.keys(DEFAULT_RISK) as (keyof RiskSettings)[]).map(k => { const c = checkRiskField(k, rr[k]); return [k, c.ok ? c.value : DEFAULT_RISK[k]]; })) as unknown as RiskSettings;
  return { selected, tf, minRR, maxSpreadPoints, watchlists, risk };
}

export function loadPrefs(storage: Storage | null, known: readonly string[]): ScanPrefs {
  try { const raw = storage?.getItem(SCAN_KEY); return sanitizePrefs(raw ? JSON.parse(raw) : null, known); } catch { return sanitizePrefs(null, known); }
}
export function savePrefs(storage: Storage | null, p: ScanPrefs): boolean {
  try { storage?.setItem(SCAN_KEY, JSON.stringify(p)); return !!storage; } catch { return false; }
}

/* ------------------------------------------------------------------ loss limits */
export interface LossFacts {
  readonly equity: number | null;
  readonly dailyRealized: number | null;
  readonly floating: number | null;
  /** Realised net P&L since Monday 00:00 UTC (deals incl. commission, swap, fee), or null when the history is not loaded. */
  readonly weekRealized: number | null;
}
export interface LossState {
  readonly dailyLoss: number | null;
  readonly dailyPct: number | null;
  readonly weeklyLoss: number | null;
  readonly weeklyPct: number | null;
  readonly level: 'OK' | 'WARN' | 'BLOCKED' | 'UNKNOWN';
  readonly detail: string;
}
export const WARN_FRACTION = 0.8;

/** Realised + unrealised (+ costs, as the broker nets them) against the daily and weekly stops. */
export function lossState(f: LossFacts, r: RiskSettings, bridgeDailyCapPct: number | null = null): LossState {
  const dailyCap = bridgeDailyCapPct !== null && bridgeDailyCapPct > 0 ? Math.min(bridgeDailyCapPct, r.maxDailyLossPct) : r.maxDailyLossPct;
  if (!fin(f.equity) || f.equity <= 0) return { dailyLoss: null, dailyPct: null, weeklyLoss: null, weeklyPct: null, level: 'UNKNOWN', detail: 'Account equity is not available yet (connect the PC bridge to a verified DEMO account).' };
  if (!fin(f.dailyRealized) || !fin(f.floating)) return { dailyLoss: null, dailyPct: null, weeklyLoss: null, weeklyPct: null, level: 'UNKNOWN', detail: 'Today\'s realised / open P&L is not reported yet; new approvals wait for it.' };
  const dl = Math.max(0, -(f.dailyRealized + f.floating)), dp = (dl / f.equity) * 100;
  const wl = fin(f.weekRealized) ? Math.max(0, -(f.weekRealized + f.floating)) : null, wp = wl !== null ? (wl / f.equity) * 100 : null;
  if (dp >= dailyCap - 1e-9) return { dailyLoss: dl, dailyPct: dp, weeklyLoss: wl, weeklyPct: wp, level: 'BLOCKED', detail: 'Daily loss ' + dp.toFixed(2) + '% (realised + open) has reached the ' + dailyCap + '% limit. New approvals are blocked until it recovers or the UTC day ends.' };
  if (wp !== null && wp >= r.maxWeeklyLossPct - 1e-9) return { dailyLoss: dl, dailyPct: dp, weeklyLoss: wl, weeklyPct: wp, level: 'BLOCKED', detail: 'Weekly loss ' + wp.toFixed(2) + '% has reached the ' + r.maxWeeklyLossPct + '% limit. New approvals are blocked until Monday 00:00 UTC.' };
  if (wp === null) return { dailyLoss: dl, dailyPct: dp, weeklyLoss: null, weeklyPct: null, level: 'UNKNOWN', detail: 'This week\'s closed-deal history is not loaded, so the weekly loss limit cannot be checked; approvals wait for it.' };
  const warn = dp >= dailyCap * WARN_FRACTION || wp >= r.maxWeeklyLossPct * WARN_FRACTION;
  return { dailyLoss: dl, dailyPct: dp, weeklyLoss: wl, weeklyPct: wp, level: warn ? 'WARN' : 'OK',
    detail: (warn ? 'Warning: close to a loss limit. ' : '') + 'Daily ' + dp.toFixed(2) + '% of ' + dailyCap + '% · weekly ' + wp.toFixed(2) + '% of ' + r.maxWeeklyLossPct + '%.' };
}

/** Monday 00:00 UTC of the week containing `now`. */
export function weekStartUtc(now: number): number {
  const d = new Date(now);
  const day = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}
export function weekRealizedFrom(deals: readonly { at: number; net: number; entry?: string }[] | null, now: number): number | null {
  if (!deals) return null;
  const from = weekStartUtc(now);
  return deals.filter(d => d.at >= from && d.entry !== 'IN').reduce((a, d) => a + (fin(d.net) ? d.net : 0), 0);
}

/* ------------------------------------------------------------------ order basket */
export interface Candidate { readonly key: string; readonly display: string; readonly brokerSymbol: string | null; readonly direction: Decision; readonly entry: number | null; readonly sl: number | null; readonly tp: number | null; readonly fresh: boolean; readonly expiresAt: number | null; readonly dataQuality: string }
export interface OpenPos { readonly symbol: string; readonly volume: number; readonly entry: number; readonly sl: number | null; readonly side: 'BUY' | 'SELL' }
export interface BasketFacts {
  readonly environment: 'demo' | 'real' | null;
  readonly equity: number | null;
  readonly margin: number | null;
  readonly positions: readonly OpenPos[] | null;
  readonly pendingOrders: number | null;
  /** Money lost per position if its stop is hit (null = unknown → blocks). */
  readonly openRiskMoney: number | null;
  readonly loss: LossState;
  /** Bridge DEMO manual position limit (capability.demoMaxOpenPositions). */
  readonly bridgePositionCap: number;
  readonly sessionCount: number;
  readonly usedKeys: ReadonlySet<string>;
  readonly now: number;
}
export interface BasketLine { readonly key: string; readonly ok: boolean; readonly reasons: readonly string[] }

/** Each signal is validated on its own, then counted against the cumulative limits in the order given. */
export function basketCheck(cands: readonly Candidate[], r: RiskSettings, f: BasketFacts): { lines: BasketLine[]; ok: boolean; summary: string } {
  const lines: BasketLine[] = [];
  const global: string[] = [];
  if (f.environment !== 'demo') global.push(f.environment === 'real' ? 'This scanner places DEMO orders only; the connected account is REAL.' : 'No verified DEMO account is connected.');
  if (f.loss.level === 'BLOCKED' || f.loss.level === 'UNKNOWN') global.push(f.loss.detail);
  if (f.positions === null) global.push('Open positions are not loaded yet; the position limits cannot be checked.');
  if (f.pendingOrders !== null && f.pendingOrders > 0) global.push('A pending order is open on the account; protected entry allows no new order while it exists.');
  if (f.openRiskMoney === null && (f.positions?.length ?? 0) > 0) global.push('An open position has no stop-loss, so the combined risk cannot be checked.');
  if (cands.length > r.maxSelected) global.push(cands.length + ' signals selected; your limit is ' + r.maxSelected + ' per review.');
  const cap = Math.min(r.maxConcurrent, Math.max(1, f.bridgePositionCap));
  let open = f.positions?.length ?? 0, session = f.sessionCount;
  let riskPct = f.equity && f.openRiskMoney !== null ? (f.openRiskMoney / f.equity) * 100 : 0;
  const held = new Set((f.positions ?? []).map(p => canon(p.symbol)));
  for (const c of cands) {
    const why: string[] = [];
    if (c.direction === 'WAIT') why.push('WAIT is not an order.');
    if (c.entry === null || c.sl === null || c.tp === null) why.push('Missing entry, stop-loss or take-profit.');
    if (!c.fresh || (c.expiresAt !== null && f.now > c.expiresAt)) why.push('Signal expired or data stale; rescan first.');
    if (c.dataQuality === 'STALE' || c.dataQuality === 'INSUFFICIENT') why.push('Data quality ' + c.dataQuality + '.');
    if (f.usedKeys.has(c.key)) why.push('An order for this exact signal was already accepted (idempotency key).');
    const sym = canon(c.brokerSymbol ?? c.display);
    if ([...held].some(h => h === sym || h.startsWith(canon(c.display)))) why.push(c.display + ' already has an open or selected position (max ' + r.maxPerInstrument + ' per instrument).');
    if (open + 1 > cap) why.push('Concurrent limit: ' + open + ' open/selected, limit ' + cap + (f.bridgePositionCap < r.maxConcurrent ? ' (bridge DEMO limit; raise it with the Sniper control "Max open positions")' : '') + '.');
    if (session + 1 > r.maxPerSession) why.push('Session limit: ' + session + ' orders today, limit ' + r.maxPerSession + '.');
    if (riskPct + r.riskPct > r.maxAggregateRiskPct + 1e-9) why.push('Aggregate risk would be ' + (riskPct + r.riskPct).toFixed(2) + '% of equity (limit ' + r.maxAggregateRiskPct + '%).');
    const ok = global.length === 0 && why.length === 0;
    if (ok) { open++; session++; riskPct += r.riskPct; held.add(sym); }
    lines.push({ key: c.key, ok, reasons: [...global, ...why] });
  }
  const okN = lines.filter(l => l.ok).length;
  return { lines, ok: okN > 0 && okN === lines.length, summary: cands.length === 0 ? 'No signal selected.' : okN + ' of ' + cands.length + ' selected signals pass the local checks' + (global.length ? ' — ' + global[0] : '') + '.' };
}
const canon = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Margin exposure after a broker preview: used margin + this order's broker margin, % of equity. */
export function exposureCheck(margin: number | null, previewMargin: number | null, equity: number | null, r: RiskSettings): { ok: boolean; detail: string } {
  if (!fin(margin) || !fin(previewMargin) || !fin(equity) || equity <= 0) return { ok: false, detail: 'Margin exposure cannot be computed (needs used margin, the broker preview margin and equity).' };
  const pct = ((margin + previewMargin) / equity) * 100;
  return { ok: pct <= r.maxExposurePct + 1e-9, detail: 'Margin exposure after this order ' + pct.toFixed(1) + '% of equity (limit ' + r.maxExposurePct + '%).' };
}

/** Money at risk if every open stop is hit (null when a position has no stop). */
export function openRiskMoney(positions: readonly OpenPos[], lossPerPriceUnit: (p: OpenPos) => number | null): number | null {
  let total = 0;
  for (const p of positions) {
    if (!fin(p.sl) || p.sl <= 0) return null;
    const per = lossPerPriceUnit(p);
    if (per === null) return null;
    total += Math.max(0, (p.side === 'BUY' ? p.entry - p.sl : p.sl - p.entry)) * per;
  }
  return total;
}

/* ------------------------------------------------------------------ accepted orders (idempotency + session count) */
export interface OrderRecord { readonly key: string; readonly display: string; readonly direction: 'BUY' | 'SELL'; readonly at: number; readonly status: 'ACCEPTED' | 'REJECTED' | 'CANCELLED'; readonly detail: string }
export function loadOrders(storage: Storage | null): OrderRecord[] {
  try { const raw = JSON.parse(storage?.getItem(ORDERS_KEY) ?? '[]'); return Array.isArray(raw) ? raw.filter(isObj).filter(o => typeof o.key === 'string' && fin(o.at)).slice(0, 300) as unknown as OrderRecord[] : []; } catch { return []; }
}
export function saveOrders(storage: Storage | null, list: readonly OrderRecord[]): void { try { storage?.setItem(ORDERS_KEY, JSON.stringify(list.slice(0, 300))); } catch { /* optional */ } }
const dayStart = (now: number) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
/** Only accepted orders are active: rejected and cancelled ones never consume a key or a session slot. */
export function usedKeys(list: readonly OrderRecord[]): Set<string> { return new Set(list.filter(o => o.status === 'ACCEPTED').map(o => o.key)); }
export function sessionCount(list: readonly OrderRecord[], now: number): number { const from = dayStart(now); return list.filter(o => o.status === 'ACCEPTED' && o.at >= from).length; }
export const signalKey = (display: string, tf: string, direction: string, at: number | null) => [display, tf, direction, at ?? 'na'].join('|');

/* ------------------------------------------------------------------ performance */
export interface PerfRecord {
  readonly id: string;
  readonly display: string;
  readonly tf: string;
  readonly direction: Decision;
  readonly at: number;
  readonly entry: number | null;
  readonly sl: number | null;
  readonly tp: number | null;
  readonly score: number;
  readonly models: readonly { readonly id: string; readonly vote: string }[];
  outcome: 'OPEN' | 'CORRECT' | 'INCORRECT' | 'UNRESOLVED' | 'AMBIGUOUS' | 'NONE';
  mae: number | null;
  mfe: number | null;
  rrAchieved: number | null;
  resolvedAt: number | null;
}
export const RESOLVE_BARS = 48;
export function loadPerf(storage: Storage | null): PerfRecord[] {
  try { const raw = JSON.parse(storage?.getItem(PERF_KEY) ?? '[]'); return Array.isArray(raw) ? raw.filter(isObj).filter(r => typeof r.id === 'string' && fin(r.at)).slice(0, 500) as unknown as PerfRecord[] : []; } catch { return []; }
}
export function savePerf(storage: Storage | null, list: readonly PerfRecord[]): void { try { storage?.setItem(PERF_KEY, JSON.stringify(list.slice(0, 500))); } catch { /* optional */ } }

/** Add a new signal reading (one per market / timeframe / candle). */
export function recordSignal(list: PerfRecord[], r: Omit<PerfRecord, 'outcome' | 'mae' | 'mfe' | 'rrAchieved' | 'resolvedAt'>): PerfRecord[] {
  if (list.some(x => x.id === r.id)) return list;
  const rec: PerfRecord = { ...r, outcome: r.direction === 'WAIT' ? 'NONE' : 'OPEN', mae: null, mfe: null, rrAchieved: null, resolvedAt: null };
  return [rec, ...list].slice(0, 500);
}

/**
 * Resolve open signals against closed candles that started AFTER the signal (t >= at). A bar that touches
 * both stop and target is AMBIGUOUS (the order inside the bar cannot be established from OHLC) and is
 * excluded from the hit rate. MAE / MFE are in R (stop distance).
 */
export function resolveSignals(list: PerfRecord[], display: string, tf: string, bars: readonly { t: number; h: number; l: number; c: number }[]): PerfRecord[] {
  return list.map(r => {
    if (r.display !== display || r.tf !== tf || r.outcome !== 'OPEN' || r.entry === null || r.sl === null || r.tp === null) return r;
    const risk = Math.abs(r.entry - r.sl);
    if (!(risk > 0)) return r;
    const buy = r.direction === 'BUY';
    const after = bars.filter(b => b.t >= r.at);
    let mae = 0, mfe = 0;
    for (const b of after) {
      const adverse = buy ? (r.entry - b.l) / risk : (b.h - r.entry) / risk;
      const favour = buy ? (b.h - r.entry) / risk : (r.entry - b.l) / risk;
      mae = Math.max(mae, adverse); mfe = Math.max(mfe, favour);
      const hitSl = buy ? b.l <= r.sl : b.h >= r.sl, hitTp = buy ? b.h >= r.tp : b.l <= r.tp;
      if (hitSl && hitTp) return { ...r, outcome: 'AMBIGUOUS' as const, mae: round2(mae), mfe: round2(mfe), rrAchieved: null, resolvedAt: b.t };
      if (hitSl) return { ...r, outcome: 'INCORRECT' as const, mae: round2(mae), mfe: round2(mfe), rrAchieved: -1, resolvedAt: b.t };
      if (hitTp) return { ...r, outcome: 'CORRECT' as const, mae: round2(mae), mfe: round2(mfe), rrAchieved: round2(Math.abs(r.tp - r.entry) / risk), resolvedAt: b.t };
    }
    if (after.length >= RESOLVE_BARS) {
      const last = after[after.length - 1] as { c: number; t: number };
      return { ...r, outcome: 'UNRESOLVED' as const, mae: round2(mae), mfe: round2(mfe), rrAchieved: round2((buy ? last.c - r.entry : r.entry - last.c) / risk), resolvedAt: last.t };
    }
    return { ...r, mae: after.length ? round2(mae) : null, mfe: after.length ? round2(mfe) : null };
  });
}
const round2 = (v: number) => Math.round(v * 100) / 100;

export interface PerfGroup { readonly key: string; readonly total: number; readonly correct: number; readonly incorrect: number; readonly unresolved: number; readonly open: number; readonly accuracy: number | null }
export interface PerfStats {
  readonly total: number; readonly buy: number; readonly sell: number; readonly wait: number;
  readonly correct: number; readonly incorrect: number; readonly unresolved: number; readonly open: number; readonly ambiguous: number;
  /** correct / (correct + incorrect): resolved signals only; null with none resolved. */
  readonly accuracy: number | null;
  readonly avgMae: number | null; readonly avgMfe: number | null; readonly avgRR: number | null;
  readonly byInstrument: readonly PerfGroup[]; readonly byTimeframe: readonly PerfGroup[]; readonly byModel: readonly PerfGroup[];
}
export function perfStats(list: readonly PerfRecord[]): PerfStats {
  const dir = list.filter(r => r.direction !== 'WAIT');
  const n = (o: PerfRecord['outcome']) => dir.filter(r => r.outcome === o).length;
  const correct = n('CORRECT'), incorrect = n('INCORRECT'), ambiguous = n('AMBIGUOUS');
  const resolved = dir.filter(r => r.outcome === 'CORRECT' || r.outcome === 'INCORRECT' || r.outcome === 'UNRESOLVED' || r.outcome === 'AMBIGUOUS');
  const avg = (vals: (number | null)[]) => { const v = vals.filter(fin); return v.length ? round2(v.reduce((a, b) => a + b, 0) / v.length) : null; };
  const group = (keyOf: (r: PerfRecord) => string[]): PerfGroup[] => {
    const m = new Map<string, PerfRecord[]>();
    for (const r of dir) for (const k of keyOf(r)) m.set(k, [...(m.get(k) ?? []), r]);
    return [...m.entries()].map(([key, rs]) => {
      const c = rs.filter(r => r.outcome === 'CORRECT').length, i = rs.filter(r => r.outcome === 'INCORRECT').length;
      return { key, total: rs.length, correct: c, incorrect: i, unresolved: rs.filter(r => r.outcome === 'UNRESOLVED').length, open: rs.filter(r => r.outcome === 'OPEN').length, accuracy: c + i ? round2((c / (c + i)) * 100) : null };
    }).sort((a, b) => b.total - a.total);
  };
  // A model is credited with a signal when it voted in the signal's direction.
  const modelKeys = (r: PerfRecord) => r.models.filter(m => (m.vote === 'BULLISH' && r.direction === 'BUY') || (m.vote === 'BEARISH' && r.direction === 'SELL')).map(m => m.id);
  return { total: list.length, buy: list.filter(r => r.direction === 'BUY').length, sell: list.filter(r => r.direction === 'SELL').length, wait: list.filter(r => r.direction === 'WAIT').length,
    correct, incorrect, unresolved: n('UNRESOLVED'), open: n('OPEN'), ambiguous, accuracy: correct + incorrect ? round2((correct / (correct + incorrect)) * 100) : null,
    avgMae: avg(resolved.map(r => r.mae)), avgMfe: avg(resolved.map(r => r.mfe)), avgRR: avg(resolved.map(r => r.rrAchieved)),
    byInstrument: group(r => [r.display]), byTimeframe: group(r => [r.tf]), byModel: group(modelKeys) };
}
