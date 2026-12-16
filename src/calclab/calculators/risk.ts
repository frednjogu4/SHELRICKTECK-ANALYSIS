/*
 * Risk / reward analysis and position-sizing EDUCATION. Hypothetical
 * arithmetic only — nothing here places, sizes or modifies an order.
 */
import { Dec, fmt } from '../decimal.ts';
import { HUNDRED, ONE, Reader, done, pct } from '../core.ts';
import { CCY_FIELD, INSTRUMENT_FIELD, RATE_FIELDS, SPEC_FIELDS, ACCOUNT_CCYS, kindOf, quoteSource, quoteToAccount, rateRow, resolveSpec, specOf } from '../market.ts';
import type { CalcDef, ChartSpec, DataSource, Row } from '../types.ts';

const DIRS = ['BUY', 'SELL'] as const;
const DIR_FIELD = { key: 'dir', label: 'Direction (hypothetical)', kind: 'select' as const, def: 'BUY', options: [{ value: 'BUY', label: 'BUY (long)' }, { value: 'SELL', label: 'SELL (short)' }] };

/** Direction rules for BUY and SELL stop / target placement. */
export function checkLevels(dir: 'BUY' | 'SELL', entry: Dec, sl: Dec, tp: Dec | null): string | null {
  if (dir === 'BUY') {
    if (!sl.lt(entry)) return 'For a BUY, the stop-loss must be below the entry.';
    if (tp && !tp.gt(entry)) return 'For a BUY, the take-profit must be above the entry.';
  } else {
    if (!sl.gt(entry)) return 'For a SELL, the stop-loss must be above the entry.';
    if (tp && !tp.lt(entry)) return 'For a SELL, the take-profit must be below the entry.';
  }
  return null;
}

/** Break-even win rate for a reward:risk ratio (no costs): 1 ÷ (1 + R). */
export const breakEvenWinRate = (rr: Dec): Dec => ONE.div(ONE.plus(rr)).times(HUNDRED);

export const riskReward: CalcDef = {
  id: 'risk-reward', name: 'Risk / reward analysis', category: 'risk', version: 'risk-reward@1',
  summary: 'Price risk and reward, R:R, simulated loss and gain, break-even price and break-even win rate for a hypothetical BUY or SELL.',
  keywords: ['risk', 'reward', 'rr', 'r:r', 'stop', 'target', 'break-even', 'win rate'],
  fields: [
    INSTRUMENT_FIELD('XAU/USD', 'Instrument (optional — for pips and precision)', true),
    DIR_FIELD,
    { key: 'entry', label: 'Hypothetical entry', kind: 'number', def: '2350.00' },
    { key: 'sl', label: 'Stop-loss', kind: 'number', def: '2338.00' },
    { key: 'tp', label: 'Take-profit', kind: 'number', def: '2380.00' },
    { key: 'ref', label: 'Reference price (optional)', kind: 'number', def: '', placeholder: 'blank = latest app quote if LIVE/DELAYED' },
    CCY_FIELD,
    { key: 'acct', label: 'Account value (simulated)', kind: 'number', def: '10000' },
    { key: 'riskPct', label: 'Risk per idea (%)', kind: 'number', def: '1' },
    { key: 'cost', label: 'Round-trip cost in price (spread + fees, optional)', kind: 'number', def: '', advanced: true, help: 'Added to the risk and removed from the reward; moves the break-even price.' }
  ],
  compute(v, ctx) {
    const r = new Reader(v);
    const sym = r.raw('sym');
    const inst = sym ? ctx.instrument(sym) : null;
    if (sym && !inst) r.error('Unknown instrument.');
    if (inst) r.row({ label: 'Instrument', value: inst.symbol, unit: inst.name });
    const dir = r.pick('dir', 'Direction', DIRS);
    const entry = r.num('entry', 'Entry', { gt: 0 }), sl = r.num('sl', 'Stop-loss', { gt: 0 }), tp = r.num('tp', 'Take-profit', { gt: 0 });
    const refIn = r.num('ref', 'Reference price', { gt: 0, optional: true });
    const ccy = r.pick('ccy', 'Account currency', ACCOUNT_CCYS);
    const acct = r.num('acct', 'Account value', { gt: 0, unit: ccy }), riskPct = r.num('riskPct', 'Risk', { gt: 0, max: 100, unit: '%' });
    const cost = r.num('cost', 'Round-trip cost', { min: 0, optional: true });
    if (entry && sl && tp) { const e = checkLevels(dir, entry, sl, tp); if (e) r.error(e); }
    if (!r.ok || !entry || !sl || !tp || !acct || !riskPct) return done(r, { formula: [], steps: [], results: [], interpretation: '' });

    const sources: DataSource[] = [];
    let ref = refIn, refNote = refIn ? 'entered' : '';
    if (!ref && inst) {
      const q = ctx.quote(inst.symbol);
      sources.push(quoteSource(inst.symbol, q));
      if ((q.state === 'LIVE' || q.state === 'DELAYED') && q.price) { ref = new Dec(q.price); refNote = `${q.state} app quote`; }
    }
    const digits = inst ? inst.digits : Math.max(entry.decimalPlaces(), sl.decimalPlaces(), tp.decimalPlaces());
    const s = dir === 'BUY' ? 1 : -1;
    const c = cost ?? new Dec(0);
    const risk = entry.minus(sl).abs(), reward = tp.minus(entry).abs();
    const rr = reward.div(risk);
    const effRisk = risk.plus(c), effReward = reward.minus(c);
    const effRr = effReward.div(effRisk);
    const riskAmt = acct.times(riskPct).div(HUNDRED);
    const gain = riskAmt.times(rr);
    const be = entry.plus(c.times(s));
    const beWr = breakEvenWinRate(rr);
    const beWrC = effReward.gt(0) ? breakEvenWinRate(effRr) : null;
    const spec = inst ? specOf(inst).spec : null;
    const pip = spec ? new Dec(spec.pip) : null;

    const results: Row[] = [
      { label: 'Reward : risk', value: `${fmt(rr, 2)} : 1`, tone: rr.gte(1) ? 'bull' : 'warn' },
      { label: 'Price risk (entry → stop)', value: fmt(risk, digits), unit: pip ? `${fmt(risk.div(pip), 1)} pips` : undefined },
      { label: 'Price reward (entry → target)', value: fmt(reward, digits), unit: pip ? `${fmt(reward.div(pip), 1)} pips` : undefined },
      { label: 'Simulated loss at stop', value: `−${fmt(riskAmt, 2)} ${ccy}`, tone: 'bear', note: `${riskPct}% of ${fmt(acct, 2)}` },
      { label: 'Simulated gain at target', value: `+${fmt(gain, 2)} ${ccy}`, tone: 'bull' },
      { label: 'Stop distance', value: pct(risk.div(entry).times(HUNDRED), 3, false), unit: 'of entry' },
      { label: 'Target distance', value: pct(reward.div(entry).times(HUNDRED), 3, false), unit: 'of entry' },
      { label: 'Break-even price', value: fmt(be, digits), note: c.isZero() ? 'equal to entry (no costs entered)' : `entry ${s > 0 ? '+' : '−'} costs` },
      { label: 'Break-even win rate', value: pct(beWr, 2, false), note: 'win rate at which the expected result is zero (no costs)' }
    ];
    if (cost) results.push({ label: 'R:R after costs', value: effReward.gt(0) ? `${fmt(effRr, 2)} : 1` : 'No reward left after costs', tone: effReward.gt(0) ? 'neutral' : 'bear' }, { label: 'Break-even win rate after costs', value: beWrC ? pct(beWrC, 2, false) : 'N/A' });
    if (ref) results.push({ label: 'Reference → entry', value: fmt(entry.minus(ref), digits, { sign: true }), unit: refNote, note: pct(entry.minus(ref).div(ref).times(HUNDRED), 3) });

    const chart: ChartSpec = {
      kind: 'levels', digits,
      levels: [
        { label: 'Take-profit', price: tp.toNumber(), tone: 'bull' },
        { label: 'Entry', price: entry.toNumber(), tone: 'gold' },
        { label: 'Stop-loss', price: sl.toNumber(), tone: 'bear' },
        ...(!c.isZero() ? [{ label: 'Break-even', price: be.toNumber(), tone: 'neutral' as const }] : [])
      ],
      ref: ref ? ref.toNumber() : null
    };
    return done(r, {
      instrument: inst?.symbol ?? null,
      formula: [
        'Risk = |Entry − Stop|, Reward = |Target − Entry|', 'R:R = Reward ÷ Risk', 'Simulated loss = Account × Risk% ÷ 100; Simulated gain = loss × R:R',
        'Break-even win rate = 1 ÷ (1 + R:R) × 100', 'With costs C: Risk + C, Reward − C, break-even price = Entry ± C (BUY +, SELL −)'
      ],
      steps: [
        `|${entry} − ${sl}| = ${risk}`, `|${tp} − ${entry}| = ${reward}`, `${reward} ÷ ${risk} = ${fmt(rr, 6)}`,
        `${acct} × ${riskPct} ÷ 100 = ${fmt(riskAmt, 4)} ${ccy}`, `${fmt(riskAmt, 4)} × ${fmt(rr, 6)} = ${fmt(gain, 4)} ${ccy}`, `1 ÷ (1 + ${fmt(rr, 6)}) × 100 = ${fmt(beWr, 4)}%`
      ],
      results,
      interpretation: `${dir} idea: every ${fmt(risk, digits)} of risk targets ${fmt(reward, digits)} (${fmt(rr, 2)}R). It needs to be right more than ${fmt(beWr, 1)}% of the time just to break even before costs. Hypothetical — not an instruction and not a probability.`,
      assumptions: ['Fills exactly at the entry, stop and target (no slippage or gaps) unless a cost is entered.', 'The simulated money figures assume the position is sized so the stop loses exactly the risk amount — see Position Sizing Education.'],
      missing: [...(!ref ? ['No reference price (none entered and no LIVE/DELAYED app quote).'] : []), ...(inst && !spec ? [`No pip definition for ${inst.symbol} in the app table — pips not shown.`] : [])],
      limitations: ['A break-even win rate is arithmetic about this R:R; it says nothing about how often the idea would work.'],
      chart, sources
    });
  }
};

export const positionSize: CalcDef = {
  id: 'position-size', name: 'Position sizing (education)', category: 'sizing', version: 'position-size@1',
  summary: 'Risk amount, stop distance, the size at which the stop loses exactly that amount, exposure and pip value — with every assumption stated.',
  keywords: ['position', 'size', 'lot', 'lots', 'sizing', 'risk', 'pip value', 'exposure'],
  fields: [
    INSTRUMENT_FIELD('EUR/USD'),
    CCY_FIELD,
    { key: 'bal', label: 'Account balance (simulated)', kind: 'number', def: '10000' },
    { key: 'riskPct', label: 'Risk (%)', kind: 'number', def: '1' },
    DIR_FIELD,
    { key: 'entry', label: 'Hypothetical entry', kind: 'number', def: '1.08500' },
    { key: 'sl', label: 'Stop-loss', kind: 'number', def: '1.08200' },
    { key: 'step', label: 'Lot step (rounding down)', kind: 'number', def: '0.01', advanced: true, help: 'Sizes are rounded DOWN to this step so the loss at the stop never exceeds the risk amount.' },
    ...SPEC_FIELDS.map(f => ({ ...f, advanced: f.key !== 'specMode' })),
    ...RATE_FIELDS()
  ],
  compute(v, ctx) {
    const r = new Reader(v);
    const spec = resolveSpec(r, v, ctx, true);
    const acct = r.pick('ccy', 'Account currency', ACCOUNT_CCYS);
    const bal = r.num('bal', 'Balance', { gt: 0, unit: acct }), riskPct = r.num('riskPct', 'Risk', { gt: 0, max: 100, unit: '%' });
    const dir = r.pick('dir', 'Direction', DIRS);
    const entry = r.num('entry', 'Entry', { gt: 0 }), sl = r.num('sl', 'Stop-loss', { gt: 0 });
    const step = r.num('step', 'Lot step', { gt: 0 });
    if (entry && sl) { const e = checkLevels(dir, entry, sl, null); if (e) r.error(e); }
    if (!r.ok || !spec || !bal || !riskPct || !entry || !sl || !step) {
      return done(r, { formula: ['Size (lots) = Risk amount ÷ (Stop distance × Contract size × Conversion rate)'], steps: [], results: [], interpretation: '' });
    }
    const rr = quoteToAccount(r, v, ctx, spec, acct, entry);
    if (!rr.ok) {
      r.error(`${rr.reason} Without a verified ${spec.quote}→${acct} rate the size in ${acct} cannot be computed. Choose “Rate I enter” to supply one (it will be labelled user-supplied).`);
      return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    }
    const rate = rr.r.rate;
    const riskAmt = bal.times(riskPct).div(HUNDRED);
    const dist = entry.minus(sl).abs();
    const lossPerLot = dist.times(spec.units).times(rate);
    const raw = riskAmt.div(lossPerLot);
    const lots = raw.div(step).floor().times(step);
    const units = lots.times(spec.units);
    const loss = lots.times(lossPerLot);
    const exposureQuote = units.times(entry);
    const exposure = exposureQuote.times(rate);
    const pipValue = spec.pip.times(spec.units).times(rate);
    const stopPips = dist.div(spec.pip);
    const kindLabel = { forex: 'forex', metal: 'metal', index: 'index', crypto: 'crypto', energy: 'energy', equity: 'equity', synthetic: 'synthetic', other: 'instrument' }[spec.kind];
    return done(r, {
      instrument: r.raw('sym') || null,
      formula: ['Risk amount = Balance × Risk% ÷ 100', 'Loss per 1.00 lot at the stop = |Entry − Stop| × Contract size × Rate(quote→account)', 'Size = Risk amount ÷ Loss per lot, rounded DOWN to the lot step', 'Exposure = Size × Contract size × Entry × Rate', 'Pip value per lot = Pip size × Contract size × Rate'],
      steps: [
        `${bal} × ${riskPct} ÷ 100 = ${fmt(riskAmt, 2)} ${acct}`, `|${entry} − ${sl}| = ${dist} (${fmt(stopPips, 1)} pips)`,
        `${dist} × ${spec.units} × ${fmt(rate, 8)} = ${fmt(lossPerLot, 4)} ${acct} per lot`, `${fmt(riskAmt, 4)} ÷ ${fmt(lossPerLot, 4)} = ${fmt(raw, 6)} → ${fmt(lots, step.decimalPlaces())} lots (step ${step})`
      ],
      results: [
        { label: 'Educational size', value: `${fmt(lots, step.decimalPlaces())} lots`, tone: lots.gt(0) ? 'gold' : 'warn', note: `${fmt(units, 2)} units · unrounded ${fmt(raw, 4)}` },
        { label: 'Risk amount', value: `${fmt(riskAmt, 2)} ${acct}` },
        { label: 'Stop distance', value: fmt(dist, spec.digits), unit: `${fmt(stopPips, 1)} pips` },
        { label: 'Loss at stop (rounded size)', value: `−${fmt(loss, 2)} ${acct}`, tone: 'bear' },
        { label: 'Notional exposure', value: `${fmt(exposure, 2)} ${acct}`, note: `${fmt(exposureQuote, 2)} ${spec.quote}` },
        { label: 'Pip value per 1.00 lot', value: `${fmt(pipValue, 4)} ${acct}` },
        rateRow(rr, spec.quote, acct)
      ],
      interpretation: lots.gt(0) ? `At ${fmt(lots, 2)} lots a move from ${entry} to the stop ${sl} would lose about ${fmt(loss, 2)} ${acct} (${riskPct}% of the balance). Educational arithmetic — not an order and not advice on size.` : `The risk amount is smaller than the loss of one lot step (${step}); the educational size rounds to 0. The smallest step would lose ${fmt(step.times(lossPerLot), 2)} ${acct}.`,
      assumptions: [spec.user ? 'USER-SUPPLIED contract specification.' : `${spec.label} — app standard table, not your broker’s specification.`, `Asset type: ${kindLabel}. ${spec.note}`, rr.r.user ? `Conversion: ${rr.r.how} (not a verified quote).` : `Conversion: ${rr.r.how}.`, 'The stop fills exactly at its price (gaps and slippage can make a real loss larger).'],
      limitations: ['Margin, leverage limits, swaps and commissions are not included.'],
      sources: [rr.r.source]
    });
  }
};

export const RISK_CALCS: readonly CalcDef[] = [riskReward];
export const SIZING_CALCS: readonly CalcDef[] = [positionSize];
export { kindOf };
