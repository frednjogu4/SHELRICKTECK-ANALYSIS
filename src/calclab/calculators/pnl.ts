/* Profit & loss SIMULATION and currency / pip mathematics. Hypothetical arithmetic only. */
import { Dec, fmt } from '../decimal.ts';
import { HUNDRED, Reader, done, pct, toneOf } from '../core.ts';
import { parseList } from './math.ts';
import { ACCOUNT_CCYS, CCY_FIELD, INSTRUMENT_FIELD, RATE_FIELDS, SPEC_FIELDS, appRate, quoteSource, quoteToAccount, rateRow, resolveSpec } from '../market.ts';
import type { CalcDef, DataSource, Row } from '../types.ts';

export interface PnlIn { dir: 'BUY' | 'SELL'; start: Dec; close: Dec; qty: Dec; mult: Dec; spread: Dec; fees: Dec; rate: Dec }
/** Net P&L in account currency: gross − spread cost − fees (fees already in account currency). */
export function pnlOf(p: PnlIn): { gross: Dec; spread: Dec; net: Dec; notional: Dec; pct: Dec; breakEven: Dec } {
  const s = p.dir === 'BUY' ? 1 : -1;
  const size = p.qty.times(p.mult);
  const gross = p.close.minus(p.start).times(s).times(size).times(p.rate);
  const spread = p.spread.times(size).times(p.rate);
  const net = gross.minus(spread).minus(p.fees);
  const notional = p.start.times(size).times(p.rate);
  const perPrice = size.times(p.rate);
  const breakEven = p.start.plus(p.spread.plus(p.fees.div(perPrice)).times(s));
  return { gross, spread, net, notional, pct: net.div(notional).times(HUNDRED), breakEven };
}

export const pnlSim: CalcDef = {
  id: 'pnl-sim', name: 'Profit & loss simulator', category: 'pnl', version: 'pnl-sim@1',
  summary: 'Gross and net simulated result with spread and fees, the break-even close price, and a comparison across several close prices.',
  keywords: ['profit', 'loss', 'pnl', 'p&l', 'simulate', 'spread', 'fees', 'break-even'],
  fields: [
    INSTRUMENT_FIELD('XAU/USD', 'Instrument (for its contract size and currency)', true),
    { key: 'dir', label: 'Direction (hypothetical)', kind: 'select', def: 'BUY', options: [{ value: 'BUY', label: 'BUY (long)' }, { value: 'SELL', label: 'SELL (short)' }] },
    { key: 'start', label: 'Start price', kind: 'number', def: '2350.00' },
    { key: 'close', label: 'Close price', kind: 'number', def: '2362.50' },
    { key: 'size', label: 'Size mode', kind: 'select', def: 'lots', options: [{ value: 'lots', label: 'Lots × contract size' }, { value: 'units', label: 'Quantity × multiplier' }] },
    { key: 'qty', label: 'Lots / quantity', kind: 'number', def: '0.10' },
    { key: 'mult', label: 'Multiplier (units per quantity)', kind: 'number', def: '1', showIf: v => v.size === 'units' },
    { key: 'pxCcy', label: 'Price currency', kind: 'select', def: 'USD', options: ACCOUNT_CCYS.map(c => ({ value: c, label: c })), showIf: v => v.size === 'units' },
    CCY_FIELD,
    { key: 'spread', label: 'Spread (in price)', kind: 'number', def: '0.30' },
    { key: 'fees', label: 'Fees / commission (account currency)', kind: 'number', def: '0' },
    { key: 'closes', label: 'Compare close prices (optional, one per line)', kind: 'textarea', def: '2340\n2345\n2355\n2365\n2375', advanced: true },
    ...SPEC_FIELDS.map(f => ({ ...f, advanced: true, showIf: (v: Record<string, string>) => v.size !== 'units' && (f.key === 'specMode' || v.specMode === 'custom') })),
    ...RATE_FIELDS()
  ],
  compute(v, ctx) {
    const r = new Reader(v);
    const mode = r.pick('size', 'Size mode', ['lots', 'units'] as const);
    let mult: Dec | null = null, pxCcy = 'USD', digits = 2;
    let specNote = '';
    const spec = mode === 'lots' ? resolveSpec(r, v, ctx, true) : null;
    const dir = r.pick('dir', 'Direction', ['BUY', 'SELL'] as const);
    const start = r.num('start', 'Start price', { gt: 0 }), close = r.num('close', 'Close price', { gt: 0 });
    const qty = r.num('qty', mode === 'lots' ? 'Lots' : 'Quantity', { gt: 0 });
    if (mode === 'units') {
      mult = r.num('mult', 'Multiplier', { gt: 0 }); pxCcy = r.pick('pxCcy', 'Price currency', ACCOUNT_CCYS);
      const inst = r.raw('sym') ? ctx.instrument(r.raw('sym')) : null; digits = inst ? inst.digits : Math.max(start?.decimalPlaces() ?? 2, 2);
      specNote = 'Quantity × multiplier as entered (no contract table used).';
    } else if (spec) { mult = spec.units; pxCcy = spec.quote; digits = spec.digits; specNote = spec.user ? 'USER-SUPPLIED specification.' : `${spec.label} — app standard table, not your broker’s.`; }
    const acct = r.pick('ccy', 'Account currency', ACCOUNT_CCYS);
    const spread = r.num('spread', 'Spread', { min: 0 }), fees = r.num('fees', 'Fees', { min: 0, unit: acct });
    const list = parseList(r.raw('closes'));
    if (list.bad.length) r.error(`Compare list: not numbers — ${list.bad.slice(0, 4).join(', ')}`);
    if (list.values.some(x => x.lte(0))) r.error('Compare list: prices must be greater than 0.');
    if (list.values.length > 40) r.error('Compare list: at most 40 prices.');
    if (!r.ok || !start || !close || !qty || !mult || !spread || !fees) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const rr = spec ? quoteToAccount(r, v, ctx, spec, acct, close) : (pxCcy === acct ? appRate(ctx, acct, acct) : quoteToAccount(r, v, ctx, { units: mult, pip: new Dec(1), quote: pxCcy, base: '', digits, label: '', user: true, kind: 'other', note: '' }, acct, close));
    if (!rr.ok) { r.error(`${rr.reason} Choose “Rate I enter” to supply one (labelled user-supplied).`); return done(r, { formula: [], steps: [], results: [], interpretation: '' }); }
    const rate = rr.r.rate;
    const p = pnlOf({ dir, start, close, qty, mult, spread, fees, rate });
    const s = dir === 'BUY' ? 1 : -1;
    const compare = list.values.map(c => ({ c, p: pnlOf({ dir, start, close: c, qty, mult, spread, fees, rate }) }));
    const results: Row[] = [
      { label: 'Simulated net result', value: `${fmt(p.net, 2, { sign: true })} ${acct}`, tone: toneOf(p.net) },
      { label: 'Gross result', value: `${fmt(p.gross, 2, { sign: true })} ${acct}`, tone: toneOf(p.gross) },
      { label: 'Spread cost', value: `−${fmt(p.spread, 2)} ${acct}` },
      { label: 'Fees', value: `−${fmt(fees, 2)} ${acct}` },
      { label: 'Net % of notional', value: pct(p.pct, 3) },
      { label: 'Break-even close price', value: fmt(p.breakEven, digits) },
      { label: 'Notional at start', value: `${fmt(p.notional, 2)} ${acct}` },
      rateRow(rr, pxCcy, acct)
    ];
    return done(r, {
      instrument: r.raw('sym') || null,
      formula: ['Gross = direction × (Close − Start) × Quantity × Multiplier × Rate', 'Spread cost = Spread × Quantity × Multiplier × Rate', 'Net = Gross − Spread cost − Fees', 'Break-even close = Start + direction × (Spread + Fees ÷ (Quantity × Multiplier × Rate))'],
      steps: [
        `${s > 0 ? '+1' : '−1'} × (${close} − ${start}) × ${qty} × ${mult} × ${fmt(rate, 8)} = ${fmt(p.gross, 4)}`,
        `${spread} × ${qty} × ${mult} × ${fmt(rate, 8)} = ${fmt(p.spread, 4)}`, `${fmt(p.gross, 4)} − ${fmt(p.spread, 4)} − ${fees} = ${fmt(p.net, 4)} ${acct}`
      ],
      results,
      interpretation: `A hypothetical ${dir} from ${start} to ${close} gives ${fmt(p.net, 2, { sign: true })} ${acct} after costs. Price must reach ${fmt(p.breakEven, digits)} just to cover the spread and fees. SIMULATED — no position exists.`,
      assumptions: [specNote, 'Spread is charged once on the round trip; fees are entered in the account currency.', rr.r.user ? `Conversion: ${rr.r.how}.` : `Conversion: ${rr.r.how}.`],
      limitations: ['Swaps / financing, slippage and partial closes are not included.'],
      table: compare.length ? { head: ['Close price', 'Gross', 'Net', 'Net %'], rows: compare.map(x => [fmt(x.c, digits), fmt(x.p.gross, 2, { sign: true }), fmt(x.p.net, 2, { sign: true }), pct(x.p.pct, 2)]) } : undefined,
      chart: compare.length ? { kind: 'bars', unit: acct, digits: 2, bars: compare.map(x => ({ label: fmt(x.c, digits), value: x.p.net.toNumber(), tone: x.p.net.gte(0) ? 'bull' as const : 'bear' as const })) } : undefined,
      sources: [rr.r.source]
    });
  }
};

export const pipValue: CalcDef = {
  id: 'pip-value', name: 'Pip / point value', category: 'pips', version: 'pip-value@1',
  summary: 'Precision, pip and tick size, tick value, contract multiplier and the value of a pip move — JPY pairs, indices, gold, silver and crypto included.',
  keywords: ['pip', 'pip value', 'tick', 'point', 'jpy', 'gold', 'contract value'],
  fields: [
    INSTRUMENT_FIELD('USD/JPY'),
    CCY_FIELD,
    { key: 'lots', label: 'Lots', kind: 'number', def: '1' },
    { key: 'pips', label: 'Move (pips / points)', kind: 'number', def: '10' },
    { key: 'price', label: 'Price (optional)', kind: 'number', def: '', placeholder: 'blank = latest app quote if LIVE/DELAYED', help: 'Used for the contract value and, when the base currency is the account currency, for the conversion.' },
    ...SPEC_FIELDS.map(f => ({ ...f, advanced: f.key !== 'specMode' })),
    ...RATE_FIELDS()
  ],
  compute(v, ctx) {
    const r = new Reader(v);
    const spec = resolveSpec(r, v, ctx, true);
    const acct = r.pick('ccy', 'Account currency', ACCOUNT_CCYS);
    const lots = r.num('lots', 'Lots', { gt: 0 }), pips = r.num('pips', 'Move', { unit: 'pips' });
    let price = r.num('price', 'Price', { gt: 0, optional: true });
    const sources: DataSource[] = [];
    const sym = r.raw('sym');
    if (!price && sym && ctx.instrument(sym)) {
      const q = ctx.quote(sym); sources.push(quoteSource(sym, q));
      if ((q.state === 'LIVE' || q.state === 'DELAYED') && q.price) price = new Dec(q.price);
    }
    if (!r.ok || !spec || !lots || !pips) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const rr = quoteToAccount(r, v, ctx, spec, acct, price);
    const tick = new Dec(10).pow(-spec.digits);
    const pipQuote = spec.pip.times(spec.units);
    const tickQuote = tick.times(spec.units);
    const moveQuote = pips.times(pipQuote).times(lots);
    const conv = rr.ok ? rr.r.rate : null;
    const results: Row[] = [
      { label: `Value of ${pips} pips × ${lots} lots`, value: conv ? `${fmt(moveQuote.times(conv), 2, { sign: true })} ${acct}` : 'UNAVAILABLE', tone: conv ? toneOf(moveQuote) : 'warn', note: `${fmt(moveQuote, 4)} ${spec.quote}` },
      { label: 'Pip size', value: spec.pip.toString() },
      { label: 'Tick size (price precision)', value: tick.toString(), unit: `${spec.digits} decimals` },
      { label: 'Ticks per pip', value: fmt(spec.pip.div(tick), 2) },
      { label: 'Pip value per 1.00 lot', value: `${fmt(pipQuote, 4)} ${spec.quote}`, note: conv ? `${fmt(pipQuote.times(conv), 4)} ${acct}` : undefined },
      { label: 'Tick value per 1.00 lot', value: `${fmt(tickQuote, 4)} ${spec.quote}`, note: conv ? `${fmt(tickQuote.times(conv), 4)} ${acct}` : undefined },
      { label: 'Contract multiplier', value: `${fmt(spec.units, 2)} units / lot` },
      { label: 'Contract value', value: price ? `${fmt(price.times(spec.units).times(lots), 2)} ${spec.quote}` : 'N/A (no price)', note: price && conv ? `${fmt(price.times(spec.units).times(lots).times(conv), 2)} ${acct}` : undefined },
      rateRow(rr, spec.quote, acct)
    ];
    return done(r, {
      instrument: sym || null,
      formula: ['Pip value (quote currency) = Pip size × Contract size × Lots', 'Tick size = 10^−digits', 'Value in account currency = quote-currency value × Rate(quote→account)'],
      steps: [`${spec.pip} × ${spec.units} = ${fmt(pipQuote, 6)} ${spec.quote} per pip per lot`, `${pips} × ${fmt(pipQuote, 6)} × ${lots} = ${fmt(moveQuote, 6)} ${spec.quote}`, conv ? `${fmt(moveQuote, 6)} × ${fmt(conv, 8)} = ${fmt(moveQuote.times(conv), 6)} ${acct}` : 'No verified rate: account-currency value not computed.'],
      results,
      interpretation: conv ? `On ${spec.label.split(':')[0]}, one pip on 1.00 lot is worth ${fmt(pipQuote.times(conv), 2)} ${acct} at the rate shown.` : `The value is known in ${spec.quote} (${fmt(pipQuote, 2)} per pip per lot) but not in ${acct}: no verified rate.`,
      assumptions: [spec.user ? 'USER-SUPPLIED specification.' : `${spec.label} — app standard table, not your broker’s.`, ...(rr.ok ? [`Conversion: ${rr.r.how}.`] : [])],
      missing: rr.ok ? [] : [rr.reason], sources: [...sources, ...(rr.ok ? [rr.r.source] : [])]
    });
  }
};

export const fxConvert: CalcDef = {
  id: 'fx-convert', name: 'Currency converter (verified rate)', category: 'pips', version: 'fx-convert@1',
  summary: 'Converts an amount only with a LIVE or DELAYED app quote (or a rate you enter, labelled user-supplied) — shows the rate, source and time.',
  keywords: ['currency', 'fx', 'convert', 'exchange', 'rate'],
  fields: [
    { key: 'amt', label: 'Amount', kind: 'number', def: '1000' },
    { key: 'from', label: 'From', kind: 'select', def: 'EUR', options: ACCOUNT_CCYS.map(c => ({ value: c, label: c })) },
    { key: 'to', label: 'To', kind: 'select', def: 'USD', options: ACCOUNT_CCYS.map(c => ({ value: c, label: c })) },
    ...RATE_FIELDS()
  ],
  compute(v, ctx) {
    const r = new Reader(v);
    const amt = r.num('amt', 'Amount');
    const from = r.pick('from', 'From', ACCOUNT_CCYS), to = r.pick('to', 'To', ACCOUNT_CCYS);
    if (!amt) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const rr = v.rateMode === 'manual' && from !== to ? (() => { const x = r.num('rate', 'User-supplied rate', { gt: 0 }); return x ? { ok: true as const, r: { rate: x, how: `user-supplied ${from}→${to} rate ${x}`, source: { provider: 'USER-SUPPLIED (not verified by the app)', at: ctx.now, status: 'USER' }, user: true } } : { ok: false as const, reason: 'Enter the rate.' }; })() : appRate(ctx, from, to);
    if (!rr.ok) { r.error(rr.reason); return done(r, { formula: [], steps: [], results: [], interpretation: '' }); }
    const out = amt.times(rr.r.rate);
    return done(r, {
      formula: ['Converted = Amount × Rate(from→to)'], steps: [`${amt} × ${fmt(rr.r.rate, 8)} = ${fmt(out, 6)} ${to}`],
      results: [{ label: `Amount in ${to}`, value: `${fmt(out, 2)} ${to}` }, rateRow(rr, from, to), { label: 'Inverse rate', value: fmt(new Dec(1).div(rr.r.rate), 6), unit: `${from} per ${to}` }],
      interpretation: `${fmt(amt, 2)} ${from} = ${fmt(out, 2)} ${to} at the ${rr.r.user ? 'user-supplied' : rr.r.source.status} rate. Indicative — bank and broker rates include their own spread.`,
      assumptions: [rr.r.user ? 'USER-SUPPLIED rate (not verified).' : `Rate from the app price stream (${rr.r.how}).`], sources: [rr.r.source]
    });
  }
};

export const PNL_CALCS: readonly CalcDef[] = [pnlSim];
export const PIP_CALCS: readonly CalcDef[] = [pipValue, fxConvert];
