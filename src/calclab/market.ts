/*
 * Instrument specifications and currency conversion for the Calculator Lab.
 *
 * Specifications come from ONE table — the app's standard contract table in
 * src/paper/math.ts (contractOf), the table the Paper Trading simulator uses.
 * It is a stated assumption, not any broker's specification: brokers differ,
 * and every result that uses it says so. Instruments outside the table have NO
 * specification and the calculators that need one refuse to compute.
 *
 * Exchange rates come only from the app's own price stream (LIVE ≤ 15 s or
 * DELAYED ≤ 2 min, with provider and time) or from a rate the user types,
 * which is labelled USER-SUPPLIED. Nothing is estimated or assumed.
 */
import { contractOf } from '../paper/math.ts';
import { Dec, fmt } from './decimal.ts';
import type { CalcCtx, DataSource, MsInstrumentInfo, QuoteInfo, SpecInfo, Values } from './types.ts';
import type { Reader } from './core.ts';

export const ACCOUNT_CCYS = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'] as const;
export type Ccy = (typeof ACCOUNT_CCYS)[number] | string;

/** Quote freshness thresholds of the Settings & Control Centre. */
export const LIVE_MS = 15_000, DELAYED_MS = 120_000;

export function quoteState(price: number | null, at: number, now: number): QuoteInfo['state'] {
  if (price === null || !Number.isFinite(price) || price <= 0 || !at) return 'UNAVAILABLE';
  const age = now - at;
  return age <= LIVE_MS ? 'LIVE' : age <= DELAYED_MS ? 'DELAYED' : 'STALE';
}

export function kindOf(inst: MsInstrumentInfo | null): SpecInfo['kind'] {
  if (!inst) return 'other';
  const s = inst.symbol.toUpperCase();
  if (inst.category === 'forex') return 'forex';
  if (inst.category === 'commodities') return /^X(AU|AG|PT|PD)/.test(s) ? 'metal' : /OIL/.test(s) ? 'energy' : 'other';
  if (inst.category === 'crypto') return 'crypto';
  if (inst.category === 'indices') return 'index';
  if (inst.category === 'synthetics') return 'synthetic';
  if (inst.category === 'stocks' || inst.category === 'equities') return 'equity';
  return 'other';
}

const KIND_NOTE: Record<SpecInfo['kind'], string> = {
  forex: 'Forex: size in lots of the base currency; P/L accrues in the quote currency.',
  metal: 'Metals: size in lots of troy ounces; P/L accrues in USD.',
  index: 'Index CFDs: size in lots of currency per index point; the point value varies by broker and contract.',
  crypto: 'Crypto: size in coins; brokers differ in contract size and fees.',
  energy: 'Energy: size in lots of barrels.',
  equity: 'Equities: size in shares; no contract multiplier is assumed.',
  synthetic: 'Synthetic indices: contract specifications are broker-defined and not in the app’s table.',
  other: 'No specification is known for this instrument.'
};

/** Standard specification for an app instrument, or none (never guessed). */
export function specOf(inst: MsInstrumentInfo | null): SpecInfo {
  const kind = kindOf(inst);
  if (!inst) return { spec: null, source: 'none', note: 'Choose an instrument.', kind };
  const spec = contractOf(inst.symbol.replace('/', ''), inst.digits);
  if (!spec) return { spec: null, source: 'none', note: `No contract specification is available for ${inst.symbol} in the app’s standard table. ${KIND_NOTE[kind]} Enter your broker’s specification under “Custom specification” to continue.`, kind };
  return { spec, source: 'standard', note: `${spec.label}. App standard table (the Paper Trading table) — an assumption; check your broker’s specification. ${KIND_NOTE[kind]}`, kind };
}

export interface Rate { readonly rate: Dec; readonly how: string; readonly source: DataSource; readonly user: boolean }
export type RateResult = { readonly ok: true; readonly r: Rate } | { readonly ok: false; readonly reason: string };

const usable = (q: QuoteInfo) => (q.state === 'LIVE' || q.state === 'DELAYED') && q.price !== null && q.price > 0;

function pairQuote(ctx: CalcCtx, a: string, b: string): { q: QuoteInfo; sym: string; inverse: boolean } | null {
  for (const [sym, inverse] of [[`${a}/${b}`, false], [`${b}/${a}`, true]] as const) {
    if (ctx.instrument(sym)) return { q: ctx.quote(sym), sym, inverse };
  }
  return null;
}

/**
 * Units of `to` per 1 unit of `from`, from the app's price stream only (direct,
 * inverse, or through USD with two verified quotes).
 */
export function appRate(ctx: CalcCtx, from: string, to: string): RateResult {
  if (from === to) return { ok: true, r: { rate: new Dec(1), how: `Same currency (${from}) — no conversion.`, source: { provider: 'none needed', at: ctx.now, status: 'N/A' }, user: false } };
  const one = (a: string, b: string): { rate: Dec; how: string; src: DataSource } | string => {
    const p = pairQuote(ctx, a, b);
    if (!p) return `No ${a}/${b} or ${b}/${a} instrument in the app.`;
    if (!usable(p.q)) return `${p.sym} quote is ${p.q.state}${p.q.at ? ` (last ${new Date(p.q.at).toISOString().slice(11, 19)} UTC)` : ''}.`;
    const px = new Dec(p.q.price as number);
    return { rate: p.inverse ? new Dec(1).div(px) : px, how: p.inverse ? `1 ÷ ${p.sym} ${px}` : `${p.sym} ${px}`, src: { provider: p.q.provider, at: p.q.at, status: p.q.state, detail: p.sym } };
  };
  const d = one(from, to);
  if (typeof d !== 'string') return { ok: true, r: { rate: d.rate, how: d.how, source: d.src, user: false } };
  if (from !== 'USD' && to !== 'USD') {
    const a = one(from, 'USD'), b = one('USD', to);
    if (typeof a !== 'string' && typeof b !== 'string') {
      const older = (a.src.at ?? 0) < (b.src.at ?? 0) ? a.src : b.src;
      return { ok: true, r: { rate: a.rate.times(b.rate), how: `${a.how} × ${b.how} (through USD)`, source: { ...older, detail: `${a.src.detail} × ${b.src.detail}` }, user: false } };
    }
  }
  return { ok: false, reason: `No verified ${from}→${to} rate: ${d}` };
}

export const RATE_FIELDS = (prefix = '') => [
  { key: prefix + 'rateMode', label: 'Conversion rate', kind: 'select' as const, def: 'app', advanced: true, options: [{ value: 'app', label: 'Verified app quote only' }, { value: 'manual', label: 'Rate I enter (user-supplied)' }], help: 'App quotes are used only while LIVE (≤ 15 s) or DELAYED (≤ 2 min). A typed rate is labelled USER-SUPPLIED in the result.' },
  { key: prefix + 'rate', label: 'User-supplied rate (units of account currency per 1 unit of the instrument’s currency)', kind: 'number' as const, def: '', advanced: true, showIf: (v: Values) => v[prefix + 'rateMode'] === 'manual' }
];

/** Conversion from an instrument's currency into the account currency, honouring the rate-mode fields. */
export function conversion(r: Reader, v: Values, ctx: CalcCtx, from: string, to: string, prefix = ''): RateResult {
  if (from === to) return appRate(ctx, from, to);
  if (v[prefix + 'rateMode'] === 'manual') {
    const x = r.num(prefix + 'rate', `${from}→${to} rate (user-supplied)`, { gt: 0 });
    if (!x) return { ok: false, reason: 'Enter the user-supplied rate.' };
    return { ok: true, r: { rate: x, how: `user-supplied ${from}→${to} rate ${x}`, source: { provider: 'USER-SUPPLIED (not verified by the app)', at: ctx.now, status: 'USER' }, user: true } };
  }
  return appRate(ctx, from, to);
}

export const rateRow = (rr: RateResult, from: string, to: string) => (rr.ok
  ? { label: `Rate ${from}→${to}`, value: fmt(rr.r.rate, 6), note: `${rr.r.how} · ${rr.r.source.provider} · ${rr.r.source.status}${rr.r.source.at ? ' · ' + new Date(rr.r.source.at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : ''}` }
  : { label: `Rate ${from}→${to}`, value: 'UNAVAILABLE', note: rr.reason, tone: 'warn' as const });

export const INSTRUMENT_FIELD = (def = 'EUR/USD', label = 'Instrument', optional = false) => ({ key: 'sym', label, kind: 'instrument' as const, def, optional });
export const CCY_FIELD = { key: 'ccy', label: 'Account currency', kind: 'select' as const, def: 'USD', options: ACCOUNT_CCYS.map(c => ({ value: c, label: c })) };

/** Data source row for an instrument quote. */
export function quoteSource(sym: string, q: QuoteInfo): DataSource {
  return { provider: q.provider, at: q.at || null, status: q.state, detail: `${sym} quote` };
}

export const SPEC_FIELDS = [
  { key: 'specMode', label: 'Contract specification', kind: 'select' as const, def: 'standard', options: [{ value: 'standard', label: 'App standard table' }, { value: 'custom', label: 'Custom (my broker’s values)' }], help: 'The app table is the Paper Trading table — an assumption. Brokers differ: use “Custom” with your broker’s contract size and pip size.' },
  { key: 'cUnits', label: 'Contract size (units per 1.00 lot)', kind: 'number' as const, def: '', showIf: (v: Values) => v.specMode === 'custom' },
  { key: 'cPip', label: 'Pip / point size (price)', kind: 'number' as const, def: '', showIf: (v: Values) => v.specMode === 'custom' },
  { key: 'cCcy', label: 'Price (quote) currency', kind: 'select' as const, def: 'USD', options: ACCOUNT_CCYS.map(c => ({ value: c, label: c })), showIf: (v: Values) => v.specMode === 'custom' }
];

export interface ResolvedSpec { readonly units: Dec; readonly pip: Dec; readonly quote: string; readonly base: string; readonly digits: number; readonly label: string; readonly user: boolean; readonly kind: SpecInfo['kind']; readonly note: string }

/** The specification for the current values: standard table or user-entered; null (with an error) when unavailable. */
export function resolveSpec(r: Reader, v: Values, ctx: CalcCtx, required = true): ResolvedSpec | null {
  const sym = r.raw('sym');
  const inst = sym ? ctx.instrument(sym) : null;
  if (sym && !inst) r.error(`Unknown instrument “${sym.slice(0, 20)}”.`);
  if (inst) r.row({ label: 'Instrument', value: inst.symbol, unit: inst.name });
  const kind = kindOf(inst);
  if (v.specMode === 'custom') {
    const units = r.num('cUnits', 'Contract size', { gt: 0, unit: 'units / lot' });
    const pip = r.num('cPip', 'Pip / point size', { gt: 0 });
    const quote = r.pick('cCcy', 'Price currency', ACCOUNT_CCYS);
    if (!units || !pip) return null;
    const digits = inst ? inst.digits : Math.max(2, pip.decimalPlaces() + 1);
    return { units, pip, quote, base: inst ? inst.symbol.split('/')[0] ?? inst.symbol : 'instrument', digits, label: `Custom: 1.00 lot = ${units} units; 1 pip = ${pip} (${quote})`, user: true, kind, note: 'USER-SUPPLIED specification — not verified by the app.' };
  }
  const info = specOf(inst);
  if (!info.spec) {
    if (required) r.error(inst ? info.note : 'Choose an instrument, or enter a custom specification.');
    return null;
  }
  r.row({ label: 'Specification', value: info.spec.label, unit: 'app standard table' });
  return { units: new Dec(info.spec.units), pip: new Dec(info.spec.pip), quote: info.spec.quote, base: info.spec.base, digits: info.spec.digits, label: info.spec.label, user: false, kind: info.kind, note: info.note };
}

/**
 * Conversion of the instrument's quote currency into the account currency.
 * When the base currency IS the account currency (e.g. USD/JPY in a USD
 * account) the instrument's own price converts it: 1 ÷ `price` (stated).
 */
export function quoteToAccount(r: Reader, v: Values, ctx: CalcCtx, spec: ResolvedSpec, acct: string, price: Dec | null): RateResult {
  if (spec.quote === acct) return appRate(ctx, acct, acct);
  if (spec.kind === 'forex' && spec.base === acct && price && price.gt(0) && v.rateMode !== 'manual') {
    return { ok: true, r: { rate: new Dec(1).div(price), how: `1 ÷ the price used in this calculation (${price})`, source: { provider: 'the price entered in this calculation', at: ctx.now, status: 'HYPOTHETICAL' }, user: true } };
  }
  return conversion(r, v, ctx, spec.quote, acct);
}
