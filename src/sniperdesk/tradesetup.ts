/*
 * Trade setup panel model (MEGA PRO Command Centre, phase 1 — 26 Dec 2026).
 *
 * Pure functions (no DOM, no network). They turn facts the desk ALREADY has into the rows of the
 * trade setup panel:
 *   - buildTradeSetup(): the selected market — the desk signal (src/sniperdesk/engine.ts / decision.ts),
 *     the local pre-order checks (preOrderChecks), the broker specification and the saved trading cost.
 *   - setupFromBackend(): one setup the bridge automation actually evaluated (bridge/autotrader.py
 *     snapshot().automation.setups), with the bridge's own MT5 order_calc_* figures and rejection code.
 *
 * Nothing is estimated. A figure that is not verified is `null` and shown as unavailable with the reason
 * (e.g. margin comes only from the broker preview; ATR only from a served timeframe analysis). The
 * confluence / confidence score is a model score, never a probability. These rows never authorise an
 * order: execution still goes through the existing preview → explicit confirmation path (manual) or the
 * bridge's own gates (automation).
 */
import type { BrokerSpec, DeskAccount, DeskSignal, PreOrder } from './engine.ts';

export type SetupTone = 'ok' | 'bad' | 'na' | 'info';
export interface SetupRow { readonly key: SetupKey; readonly label: string; readonly value: number | null; readonly text: string; readonly tone: SetupTone }
export interface TradeSetup {
  readonly source: 'DESK' | 'BRIDGE_AUTOMATION';
  readonly symbol: string;
  readonly side: 'BUY' | 'SELL' | 'WAIT';
  readonly ready: boolean;
  readonly rows: readonly SetupRow[];
  readonly reasons: readonly string[];
  readonly rejections: readonly string[];
  readonly at: number | null;
}

/** The fields the owner asked for, in display order. */
export const SETUP_KEYS = ['entry', 'sl', 'tp1', 'tp2', 'rr', 'spread', 'atr', 'costs', 'size', 'maxLoss', 'margin', 'expiry'] as const;
export type SetupKey = (typeof SETUP_KEYS)[number];
export const SETUP_LABELS: Readonly<Record<SetupKey, string>> = {
  entry: 'Entry', sl: 'Stop loss', tp1: 'TP1', tp2: 'TP2', rr: 'R:R', spread: 'Spread', atr: 'ATR', costs: 'Costs',
  size: 'Size', maxLoss: 'Max loss', margin: 'Margin', expiry: 'Expiry'
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const px = (v: number | null, digits: number | null): string => (v === null ? 'N/A' : digits !== null ? v.toFixed(Math.max(0, Math.min(8, digits))) : String(Math.round(v * 1e6) / 1e6));
const money = (v: number | null, cur: string | null): string => (v === null ? 'N/A' : v.toFixed(2) + (cur ? ' ' + cur : ''));
const row = (key: SetupKey, value: number | null, text: string, tone: SetupTone): SetupRow => ({ key, label: SETUP_LABELS[key], value, text, tone });
const until = (ms: number | null, now: number): string => {
  if (ms === null) return 'N/A';
  const left = Math.round((ms - now) / 1000);
  const at = new Date(ms).toISOString().slice(11, 16) + ' UTC';
  return left <= 0 ? 'expired at ' + at : 'valid until ' + at + ' (' + (left < 90 ? left + ' s' : Math.round(left / 60) + ' min') + ' left)';
};

export interface DeskSetupInput {
  readonly signal: DeskSignal | null;
  readonly pre: PreOrder | null;
  readonly spec: BrokerSpec | null;
  readonly account: DeskAccount | null;
  /** Round-trip trading cost per 1.00 lot (bridge fee_config); null = not configured / unknown. */
  readonly feePerLot: number | null;
  /** The broker preview's margin for this order, when a preview was made; null otherwise. */
  readonly previewMargin: number | null;
  readonly digits: number | null;
  readonly now: number;
}

/** The selected market's setup on the desk. Every number comes from the signal, the broker spec or the checks. */
export function buildTradeSetup(input: DeskSetupInput): TradeSetup | null {
  const { signal: s, pre, spec: sp, account: a, now } = input;
  if (!s) return null;
  const d = input.digits ?? sp?.digits ?? null;
  const cur = a?.currency ?? null;
  const dir = s.direction;
  const live = dir === 'BUY' || dir === 'SELL';
  const tp1 = live ? fin(s.tp1) ?? fin(s.tp) : null;
  const tp2 = live ? fin(s.tp2) : null;
  const rows: SetupRow[] = [];
  rows.push(row('entry', live ? s.entry : null, live ? (s.entryLow !== null && s.entryHigh !== null ? px(s.entryLow, d) + ' – ' + px(s.entryHigh, d) + ' (ref ' + px(s.entry, d) + ')' : px(s.entry, d)) + (s.entrySource === 'LAST_CLOSE' ? ' · last close, not a live quote' : '') : 'N/A — ' + dir, live && s.entry !== null ? 'info' : 'na'));
  rows.push(row('sl', live ? s.sl : null, live ? px(s.sl, d) : 'N/A', live && s.sl !== null ? 'info' : 'na'));
  rows.push(row('tp1', tp1, live ? px(tp1, d) : 'N/A', tp1 !== null ? 'info' : 'na'));
  rows.push(row('tp2', tp2, tp2 !== null ? px(tp2, d) : live ? 'N/A — no second target from the engine' : 'N/A', tp2 !== null ? 'info' : 'na'));
  const risk = live && s.entry !== null && s.sl !== null ? Math.abs(s.entry - s.sl) : null;
  const rr = live ? fin(s.rr) ?? (risk && tp1 !== null && s.entry !== null ? Math.round((Math.abs(tp1 - s.entry) / risk) * 100) / 100 : null) : null;
  const minRR = fin(s.minRR) ?? 2;
  rows.push(row('rr', rr, rr === null ? 'N/A' : '1 : ' + rr + ' gross (minimum 1 : ' + minRR + '; the bridge re-checks it net of costs)', rr === null ? 'na' : rr + 1e-9 >= minRR ? 'ok' : 'bad'));
  const spreadPx = sp && sp.bid !== null && sp.ask !== null ? sp.ask - sp.bid : null;
  const spreadPts = spreadPx !== null && sp?.point ? Math.round((spreadPx / sp.point) * 10) / 10 : null;
  const ratio = spreadPx !== null && risk ? Math.round((spreadPx / risk) * 1000) / 1000 : null;
  rows.push(row('spread', spreadPts, spreadPts === null ? 'N/A — no broker quote' : spreadPts + ' points' + (ratio !== null ? ' · ' + Math.round(ratio * 1000) / 10 + '% of the stop distance (limit 20%)' : ''), spreadPts === null ? 'na' : ratio !== null && ratio > 0.2 ? 'bad' : 'ok'));
  const tfEv = s.evidence.find(e => e.tf === s.tf) ?? s.evidence.find(e => e.tf === 'M5') ?? null;
  const atr = tfEv && tfEv.status === 'AVAILABLE' ? fin(tfEv.atr) : null;
  rows.push(row('atr', atr, atr === null ? 'N/A — ATR not available for ' + (s.tf ?? 'M5') : px(atr, d) + ' (' + tfEv?.tf + ')' + (risk ? ' · stop = ' + Math.round((risk / atr) * 100) / 100 + ' ATR' : ''), atr === null ? 'na' : 'info'));
  const lots = pre?.lots ?? null;
  const tv = sp?.tickValueLoss ?? sp?.tickValue ?? null;
  const spreadCost = lots !== null && spreadPx !== null && sp?.tickSize && tv ? (spreadPx / sp.tickSize) * tv * lots : null;
  const fee = input.feePerLot !== null && lots !== null ? input.feePerLot * lots : null;
  const costs = spreadCost !== null && fee !== null ? spreadCost + fee : null;
  rows.push(row('costs', costs, costs !== null ? money(costs, cur) + ' (spread ' + money(spreadCost, cur) + ' + commission ' + money(fee, cur) + ')'
    : lots === null ? 'N/A — needs a valid size' : spreadCost !== null ? 'spread ' + money(spreadCost, cur) + ' + commission UNKNOWN (trading cost not set)' : 'N/A — needs the broker tick value', costs !== null ? 'info' : 'na'));
  const volCheck = pre?.checks.find(c => c.id === 'volume');
  rows.push(row('size', lots, lots !== null ? lots + ' lots (risk-sized, rounded down)' : 'N/A' + (volCheck && volCheck.ok === false ? ' — ' + volCheck.detail : ''), lots !== null ? 'ok' : volCheck?.ok === false ? 'bad' : 'na'));
  const stopLoss = lots !== null && pre?.lossPerLot !== null && pre?.lossPerLot !== undefined ? pre.lossPerLot * lots : null;
  const maxLoss = stopLoss !== null ? stopLoss + (costs ?? 0) : null;
  const cap = pre?.riskAmount ?? null;
  rows.push(row('maxLoss', maxLoss, maxLoss === null ? 'N/A' : money(maxLoss, cur) + (costs === null ? ' + unknown costs' : ' incl. costs') + (cap !== null ? ' · cap ' + money(cap, cur) : '') + (a?.equity ? ' · ' + Math.round((maxLoss / a.equity) * 10000) / 100 + '% of equity' : ''),
    maxLoss === null ? 'na' : cap !== null && maxLoss > cap + 1e-9 ? 'bad' : 'ok'));
  const pm = fin(input.previewMargin);
  rows.push(row('margin', pm, pm !== null ? money(pm, cur) + (a?.freeMargin !== null && a?.freeMargin !== undefined ? ' of ' + money(a.freeMargin, cur) + ' free' : '') : 'From the broker preview (order_calc_margin) — press Review', pm === null ? 'na' : a?.freeMargin !== null && a?.freeMargin !== undefined && pm > a.freeMargin * 0.8 ? 'bad' : 'ok'));
  const exp = fin(s.expiresAt) ?? (s.at !== null ? s.at + 6 * 60_000 : null);
  rows.push(row('expiry', live ? exp : null, live ? until(exp, now) + (s.tf ? ' · next ' + s.tf + ' close supersedes it' : '') : 'N/A', !live || exp === null ? 'na' : exp > now ? 'ok' : 'bad'));
  const reasons = live
    ? [...(s.supporting ?? []).slice(0, 6), ...(s.models ?? []).filter(m => m.available && m.vote !== 'NEUTRAL').map(m => m.name + ': ' + m.vote.toLowerCase()), ...(s.structureText ? [s.structureText] : []),
       ...(s.score !== undefined ? ['Confluence score ' + s.score + '/100 (model score, not a probability)'] : s.confidence !== null ? ['Confidence ' + s.confidence + '/100 (model score, not a probability)'] : [])]
    : [];
  const rejections: string[] = [];
  if (!live) rejections.push(...(s.reasons.length ? s.reasons : ['The engine says WAIT.']));
  for (const c of pre?.checks ?? []) if (c.ok !== true && c.id !== 'signal') rejections.push(c.label + ': ' + (c.ok === null ? 'unverified — ' : '') + c.detail);
  for (const r of rows) if (r.tone === 'bad' && r.key !== 'size') rejections.push(r.label + ': ' + r.text);
  if (live && input.feePerLot === null) rejections.push('Costs: the trading cost per lot is not set, so the net figures are incomplete.');
  return { source: 'DESK', symbol: s.brokerSymbol, side: dir, ready: live && !!pre?.ok && rejections.length === 0, rows, reasons, rejections: [...new Set(rejections)], at: s.at };
}

/** One setup the bridge automation evaluated (bridge/autotrader.py `setups`). Bridge times are epoch seconds. */
export function setupFromBackend(raw: unknown, now: number, digits: number | null = null, currency: string | null = null): TradeSetup | null {
  if (!isObj(raw) || typeof raw.symbol !== 'string') return null;
  const side = raw.side === 'BUY' || raw.side === 'SELL' ? raw.side : 'WAIT';
  const n = (k: string) => fin(raw[k]);
  const ms = (k: string) => { const v = n(k); return v === null ? null : v > 1e11 ? v : v * 1000; };
  const rows: SetupRow[] = [];
  const entry = n('entry') ?? n('signal_entry');
  rows.push(row('entry', entry, entry === null ? 'N/A' : px(entry, digits) + (n('entry') === null ? ' (signal; market price not reached)' : ' (market ' + (side === 'BUY' ? 'ask' : 'bid') + ')'), entry === null ? 'na' : 'info'));
  rows.push(row('sl', n('sl'), px(n('sl'), digits), n('sl') === null ? 'na' : 'info'));
  rows.push(row('tp1', n('tp1'), px(n('tp1'), digits), n('tp1') === null ? 'na' : 'info'));
  rows.push(row('tp2', n('tp2'), n('tp2') === null ? 'N/A — none' : px(n('tp2'), digits) + (n('tp') !== null && n('tp') === n('tp2') ? ' (broker TP)' : ''), n('tp2') === null ? 'na' : 'info'));
  const rr = n('rr_gross'), net = n('net_rr'), minNet = n('min_net_rr');
  rows.push(row('rr', net ?? rr, rr === null && net === null ? 'N/A' : (rr !== null ? '1 : ' + rr + ' gross' : '') + (net !== null ? ' · 1 : ' + net + ' net of costs' : '') + (minNet !== null ? ' (minimum net 1 : ' + minNet + ')' : ''),
    net === null ? 'na' : minNet !== null && net + 1e-9 < minNet ? 'bad' : 'ok'));
  const ratio = n('spread_stop_ratio'), maxRatio = n('max_spread_stop_ratio');
  rows.push(row('spread', n('spread_points'), n('spread_points') === null ? 'N/A' : n('spread_points') + ' points' + (ratio !== null ? ' · ' + Math.round(ratio * 1000) / 10 + '% of the stop' : '') + (maxRatio !== null ? ' (limit ' + Math.round(maxRatio * 1000) / 10 + '%)' : ''),
    n('spread_points') === null ? 'na' : ratio !== null && maxRatio !== null && ratio > maxRatio ? 'bad' : 'ok'));
  rows.push(row('atr', n('atr'), n('atr') === null ? 'N/A — not supplied by the signal service' : px(n('atr'), digits) + ' (' + String(raw.atr_timeframe ?? '') + ')', n('atr') === null ? 'na' : 'info'));
  rows.push(row('costs', n('costs_usd'), n('costs_usd') === null ? 'N/A' : money(n('costs_usd'), currency) + ' (spread ' + money(n('spread_cost_usd'), currency) + ' + slippage reserve ' + money(n('slippage_cost_usd'), currency) + ' + commission ' + money(n('fees_usd'), currency) + ')', n('costs_usd') === null ? 'na' : 'info'));
  rows.push(row('size', n('lots'), n('lots') === null ? 'N/A' : n('lots') + ' lots', n('lots') === null ? 'na' : 'ok'));
  const cap = n('risk_cap_usd');
  rows.push(row('maxLoss', n('max_loss_usd'), n('max_loss_usd') === null ? 'N/A' : money(n('max_loss_usd'), currency) + ' incl. costs' + (n('risk_pct') !== null ? ' · ' + n('risk_pct') + '% of equity' : '') + (cap !== null ? ' · cap ' + money(cap, currency) : ''),
    n('max_loss_usd') === null ? 'na' : cap !== null && (n('max_loss_usd') as number) > cap + 0.005 ? 'bad' : 'ok'));
  const mf = n('max_margin_fraction');
  rows.push(row('margin', n('margin'), n('margin') === null ? 'N/A' : money(n('margin'), currency) + (n('margin_free') !== null ? ' of ' + money(n('margin_free'), currency) + ' free' : '') + (mf !== null ? ' (limit ' + Math.round(mf * 100) + '%)' : ''),
    n('margin') === null ? 'na' : mf !== null && n('margin_free') !== null && (n('margin') as number) > (n('margin_free') as number) * mf ? 'bad' : 'ok'));
  const exp = ms('expires_at');
  rows.push(row('expiry', exp, until(exp, now), exp === null ? 'na' : 'info'));
  const rej = isObj(raw.rejection) ? raw.rejection : null;
  const rejections = rej ? [String(rej.code ?? '') + ': ' + String(rej.reason ?? '')] : [];
  const reasons = Array.isArray(raw.reasons) ? raw.reasons.filter((x): x is string => typeof x === 'string').slice(0, 8) : [];
  return { source: 'BRIDGE_AUTOMATION', symbol: raw.symbol, side, ready: raw.ok === true, rows, reasons, rejections, at: ms('at') };
}

/** Consecutive-loss state from the bridge snapshot (automation.loss_streak). */
export function lossStreakText(raw: unknown): { readonly text: string; readonly tone: SetupTone } {
  if (!isObj(raw) || fin(raw.count) === null || fin(raw.max) === null) return { text: 'Unknown — update the local bridge', tone: 'na' };
  if (raw.halted === true) return { text: 'HALTED — ' + raw.max + ' consecutive losses; no new automatic entries until 00:00 UTC', tone: 'bad' };
  return { text: raw.count + ' of ' + raw.max + ' consecutive losses (an unproven close counts as a loss)', tone: (raw.count as number) > 0 ? 'info' : 'ok' };
}
