/* Trading mathematics — percentage, price-distance, conversion and averaging calculators (Decimal arithmetic). */
import { Dec, fmt, parseDec, sum } from '../decimal.ts';
import { HUNDRED, ONE, Reader, done, pct, toneOf } from '../core.ts';
import type { CalcDef, Values } from '../types.ts';

/** Numbers from free text: separated by new lines, commas, semicolons or spaces. */
export function parseList(text: string): { values: Dec[]; bad: string[] } {
  const values: Dec[] = [], bad: string[] = [];
  for (const tok of String(text || '').split(/[\n;,\s]+/).map(s => s.trim()).filter(Boolean)) {
    const d = parseDec(tok);
    if (d) values.push(d); else bad.push(tok.slice(0, 16));
  }
  return { values, bad };
}
/** "price quantity" pairs, one per line (comma, space or tab separated). */
export function parsePairs(text: string): { pairs: [Dec, Dec][]; bad: number[] } {
  const pairs: [Dec, Dec][] = [], bad: number[] = [];
  String(text || '').split(/\n+/).map(s => s.trim()).filter(Boolean).forEach((line, i) => {
    const parts = line.split(/[\s,;\t]+/).filter(Boolean);
    const a = parseDec(parts[0]), b = parseDec(parts[1]);
    if (parts.length === 2 && a && b) pairs.push([a, b]); else bad.push(i + 1);
  });
  return { pairs, bad };
}

const dpOf = (v: Values, key = 'dp'): number => { const d = parseDec(v[key]); return d && d.isInteger() && d.gte(0) && d.lte(10) ? d.toNumber() : 4; };
const DP_FIELD = { key: 'dp', label: 'Display decimals', kind: 'number' as const, def: '4', advanced: true, help: 'Results are rounded half-up to this many decimals for display; the full Decimal value is kept.' };

export const pctChange: CalcDef = {
  id: 'pct-change', name: 'Percentage change', category: 'math', version: 'pct-change@1',
  summary: 'Change from one value to another, the multiplier, and the move needed to recover.',
  keywords: ['percent', 'percentage', 'change', 'recovery', 'return'],
  fields: [
    { key: 'from', label: 'From (initial value)', kind: 'number', def: '100' },
    { key: 'to', label: 'To (final value)', kind: 'number', def: '92' },
    DP_FIELD
  ],
  compute(v) {
    const r = new Reader(v), dp = dpOf(v);
    const a = r.num('from', 'From', { nonzero: true }), b = r.num('to', 'To');
    if (!a || !b) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const chg = b.minus(a).div(a.abs()).times(HUNDRED);
    const mult = b.div(a);
    const back = b.isZero() ? null : a.minus(b).div(b.abs()).times(HUNDRED);
    return done(r, {
      formula: ['Change % = (To − From) ÷ |From| × 100', 'Multiplier = To ÷ From', 'Recovery % = (From − To) ÷ |To| × 100'],
      steps: [`(${b} − ${a}) ÷ |${a}| × 100 = ${fmt(chg, dp + 2)}%`, `${b} ÷ ${a} = ${fmt(mult, dp + 2)}×`, back ? `(${a} − ${b}) ÷ |${b}| × 100 = ${fmt(back, dp + 2)}%` : 'Recovery is undefined when To is 0.'],
      results: [
        { label: 'Change', value: pct(chg, dp), tone: toneOf(chg) },
        { label: 'Multiplier', value: fmt(mult, dp), unit: '×' },
        { label: 'Move needed to return to From', value: back ? pct(back, dp) : 'Undefined (To = 0)' }
      ],
      interpretation: chg.lt(-25) && back ? `A fall of ${fmt(chg.abs(), 2)}% needs a rise of ${fmt(back, 2)}% to recover — losses and recoveries are not symmetric.` : `The value changed by ${fmt(chg, 2, { sign: true })}%.`
    });
  }
};

export const gainLoss: CalcDef = {
  id: 'gain-loss', name: 'Percentage gain / loss', category: 'math', version: 'gain-loss@1',
  summary: 'Hypothetical percentage result of a long or short position between two prices.',
  keywords: ['gain', 'loss', 'percent', 'long', 'short', 'return'],
  fields: [
    { key: 'dir', label: 'Direction', kind: 'select', def: 'BUY', options: [{ value: 'BUY', label: 'BUY (long)' }, { value: 'SELL', label: 'SELL (short)' }] },
    { key: 'entry', label: 'Hypothetical entry price', kind: 'number', def: '1.1000' },
    { key: 'exit', label: 'Hypothetical exit price', kind: 'number', def: '1.1055' },
    DP_FIELD
  ],
  compute(v) {
    const r = new Reader(v), dp = dpOf(v);
    const dir = r.pick('dir', 'Direction', ['BUY', 'SELL'] as const);
    const e = r.num('entry', 'Entry', { gt: 0 }), x = r.num('exit', 'Exit', { gt: 0 });
    if (!e || !x) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const s = dir === 'BUY' ? 1 : -1;
    const g = x.minus(e).times(s).div(e).times(HUNDRED);
    return done(r, {
      formula: ['Gain/loss % = direction × (Exit − Entry) ÷ Entry × 100   (direction +1 BUY, −1 SELL)'],
      steps: [`${s > 0 ? '+1' : '−1'} × (${x} − ${e}) ÷ ${e} × 100 = ${fmt(g, dp + 2)}%`],
      results: [{ label: g.gte(0) ? 'Hypothetical gain' : 'Hypothetical loss', value: pct(g, dp), tone: toneOf(g) }, { label: 'Price move', value: fmt(x.minus(e), dp + 1, { sign: true }) }],
      interpretation: `${dir} from ${e} to ${x}: ${fmt(g, 2, { sign: true })}% before costs. Hypothetical arithmetic, not an order.`,
      limitations: ['Excludes spread, fees, swaps and leverage — see the Profit & Loss simulator.']
    });
  }
};

export const priceDistance: CalcDef = {
  id: 'price-distance', name: 'Price difference & distance', category: 'math', version: 'price-distance@1',
  summary: 'Signed difference, absolute distance, percentage and tick count between two prices.',
  keywords: ['difference', 'distance', 'ticks', 'price'],
  fields: [
    { key: 'a', label: 'Price A (reference)', kind: 'number', def: '2350.40' },
    { key: 'b', label: 'Price B', kind: 'number', def: '2362.15' },
    { key: 'tick', label: 'Tick size (optional)', kind: 'number', def: '', placeholder: 'e.g. 0.01', help: 'Smallest price increment; leave blank to skip the tick count.' },
    DP_FIELD
  ],
  compute(v) {
    const r = new Reader(v), dp = dpOf(v);
    const a = r.num('a', 'Price A', { nonzero: true }), b = r.num('b', 'Price B');
    const tick = r.num('tick', 'Tick size', { gt: 0, optional: true });
    if (!a || !b) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const diff = b.minus(a), dist = diff.abs(), p = diff.div(a.abs()).times(HUNDRED);
    const ticks = tick ? dist.div(tick) : null;
    return done(r, {
      formula: ['Difference = B − A', 'Distance = |B − A|', 'Percent = (B − A) ÷ |A| × 100', 'Ticks = Distance ÷ tick size'],
      steps: [`${b} − ${a} = ${diff}`, `|${diff}| = ${dist}`, `${diff} ÷ |${a}| × 100 = ${fmt(p, dp + 2)}%`, ...(ticks ? [`${dist} ÷ ${tick} = ${fmt(ticks, 2)} ticks`] : [])],
      results: [
        { label: 'Difference (B − A)', value: fmt(diff, dp, { sign: true }), tone: toneOf(diff) },
        { label: 'Distance', value: fmt(dist, dp) },
        { label: 'Percent of A', value: pct(p, dp) },
        { label: 'Ticks', value: ticks ? fmt(ticks, 2) : 'N/A', note: ticks && !ticks.isInteger() ? 'not a whole number of ticks — check the tick size' : undefined }
      ],
      interpretation: `B is ${fmt(dist, dp)} ${diff.gte(0) ? 'above' : 'below'} A (${fmt(p.abs(), 3)}%).`,
      missing: tick ? [] : ['Tick size not supplied: no tick count.']
    });
  }
};

export const pipsPoints: CalcDef = {
  id: 'pips-points', name: 'Points & pips conversion', category: 'math', version: 'pips-points@1',
  summary: 'Convert between a price distance, pips and points with explicitly stated sizes.',
  keywords: ['pip', 'pips', 'points', 'convert', 'ticks'],
  fields: [
    { key: 'value', label: 'Value', kind: 'number', def: '0.0025' },
    { key: 'from', label: 'Value is in', kind: 'select', def: 'price', options: [{ value: 'price', label: 'Price units' }, { value: 'pips', label: 'Pips' }, { value: 'points', label: 'Points' }] },
    { key: 'pip', label: 'Pip size', kind: 'number', def: '0.0001', help: '0.0001 for most FX pairs, 0.01 for JPY pairs; for other markets use your broker’s definition.' },
    { key: 'point', label: 'Point size', kind: 'number', def: '0.00001', help: 'The quoted price increment (often one tenth of a pip on 5-digit FX quotes).' }
  ],
  compute(v) {
    const r = new Reader(v);
    const val = r.num('value', 'Value');
    const from = r.pick('from', 'Value is in', ['price', 'pips', 'points'] as const);
    const pip = r.num('pip', 'Pip size', { gt: 0 }), point = r.num('point', 'Point size', { gt: 0 });
    if (!val || !pip || !point) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const price = from === 'price' ? val : from === 'pips' ? val.times(pip) : val.times(point);
    const pips = price.div(pip), points = price.div(point);
    return done(r, {
      formula: ['Price distance = pips × pip size = points × point size', 'Pips = price ÷ pip size', 'Points = price ÷ point size'],
      steps: [`Price distance = ${price}`, `${price} ÷ ${pip} = ${fmt(pips, 4)} pips`, `${price} ÷ ${point} = ${fmt(points, 4)} points`],
      results: [{ label: 'Pips', value: fmt(pips, 4) }, { label: 'Points', value: fmt(points, 4) }, { label: 'Price distance', value: price.toString() }, { label: 'Points per pip', value: fmt(pip.div(point), 4) }],
      interpretation: `${price} in price equals ${fmt(pips, 2)} pips or ${fmt(points, 1)} points with the sizes given.`,
      assumptions: ['Pip and point sizes are as entered; brokers define them differently for metals, indices and crypto.']
    });
  }
};

export const basisPoints: CalcDef = {
  id: 'basis-points', name: 'Basis points', category: 'math', version: 'basis-points@1',
  summary: 'Convert percentages and basis points, or measure a rate change in basis points.',
  keywords: ['bp', 'bps', 'basis', 'rate'],
  fields: [
    { key: 'mode', label: 'Mode', kind: 'select', def: 'diff', options: [{ value: 'diff', label: 'Change between two rates' }, { value: 'p2b', label: 'Percent → basis points' }, { value: 'b2p', label: 'Basis points → percent' }] },
    { key: 'a', label: 'Rate / value A (%)', kind: 'number', def: '5.25', showIf: x => x.mode !== 'b2p' },
    { key: 'b', label: 'Rate B (%)', kind: 'number', def: '5.50', showIf: x => x.mode === 'diff' },
    { key: 'bp', label: 'Basis points', kind: 'number', def: '25', showIf: x => x.mode === 'b2p' }
  ],
  compute(v) {
    const r = new Reader(v);
    const mode = r.pick('mode', 'Mode', ['diff', 'p2b', 'b2p'] as const);
    if (mode === 'b2p') {
      const bp = r.num('bp', 'Basis points');
      if (!bp) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
      const p = bp.div(100);
      return done(r, { formula: ['Percent = bp ÷ 100'], steps: [`${bp} ÷ 100 = ${p}%`], results: [{ label: 'Percent', value: p.toString() + '%' }, { label: 'Decimal', value: p.div(100).toString() }], interpretation: `${bp} bp = ${p}%.` });
    }
    const a = r.num('a', 'Rate A', { unit: '%' });
    if (mode === 'p2b') {
      if (!a) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
      const bp = a.times(100);
      return done(r, { formula: ['bp = percent × 100'], steps: [`${a} × 100 = ${bp} bp`], results: [{ label: 'Basis points', value: bp.toString(), unit: 'bp' }], interpretation: `${a}% = ${bp} basis points.` });
    }
    const b = r.num('b', 'Rate B', { unit: '%' });
    if (!a || !b) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const bp = b.minus(a).times(100);
    const rel = a.isZero() ? null : b.minus(a).div(a.abs()).times(HUNDRED);
    return done(r, {
      formula: ['Change (bp) = (B − A) × 100', 'Relative change = (B − A) ÷ |A| × 100'],
      steps: [`(${b} − ${a}) × 100 = ${bp} bp`, rel ? `(${b} − ${a}) ÷ |${a}| × 100 = ${fmt(rel, 4)}%` : 'Relative change undefined (A = 0).'],
      results: [{ label: 'Change', value: fmt(bp, 2, { sign: true }), unit: 'bp', tone: toneOf(bp) }, { label: 'Relative change', value: pct(rel, 4) }],
      interpretation: `From ${a}% to ${b}% is ${fmt(bp, 2, { sign: true })} basis points (percentage-point change ${fmt(b.minus(a), 4, { sign: true })}).`
    });
  }
};

export const ratio: CalcDef = {
  id: 'ratio', name: 'Ratio calculator', category: 'math', version: 'ratio@1',
  summary: 'A : B, both quotients and A as a percentage of B.',
  keywords: ['ratio', 'proportion', 'quotient'],
  fields: [{ key: 'a', label: 'A', kind: 'number', def: '3' }, { key: 'b', label: 'B', kind: 'number', def: '1.5' }, DP_FIELD],
  compute(v) {
    const r = new Reader(v), dp = dpOf(v);
    const a = r.num('a', 'A', { nonzero: true }), b = r.num('b', 'B', { nonzero: true });
    if (!a || !b) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const ab = a.div(b), ba = b.div(a);
    return done(r, {
      formula: ['A : B = (A ÷ B) : 1', 'A as % of B = A ÷ B × 100'],
      steps: [`${a} ÷ ${b} = ${fmt(ab, dp + 2)}`, `${b} ÷ ${a} = ${fmt(ba, dp + 2)}`],
      results: [{ label: 'A : B', value: `${fmt(ab, dp)} : 1` }, { label: 'B : A', value: `${fmt(ba, dp)} : 1` }, { label: 'A as % of B', value: pct(ab.times(HUNDRED), dp, false) }],
      interpretation: `A is ${fmt(ab, 3)} times B.`
    });
  }
};

export const averagePrice: CalcDef = {
  id: 'average-price', name: 'Average price', category: 'math', version: 'average-price@1',
  summary: 'Arithmetic mean, range and count of a list of prices.',
  keywords: ['average', 'mean', 'price', 'list'],
  fields: [{ key: 'list', label: 'Prices (one per line or comma-separated)', kind: 'textarea', def: '1.0842\n1.0851\n1.0838\n1.0860' }, DP_FIELD],
  compute(v) {
    const r = new Reader(v), dp = dpOf(v);
    const { values, bad } = parseList(r.text('list', 'Prices', { required: true }));
    if (bad.length) r.error(`Not numbers: ${bad.slice(0, 5).join(', ')}`);
    if (values.length < 1) r.error('Enter at least one price.');
    r.row({ label: 'Prices', value: values.map(x => x.toString()).join(', ').slice(0, 200), unit: `${values.length} values` });
    if (!r.ok) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const s = sum(values), m = s.div(values.length);
    const hi = Dec.max(...values), lo = Dec.min(...values);
    return done(r, {
      formula: ['Average = Σ prices ÷ n'],
      steps: [`Σ = ${s}`, `${s} ÷ ${values.length} = ${fmt(m, dp + 2)}`],
      results: [{ label: 'Average price', value: fmt(m, dp) }, { label: 'Highest', value: hi.toString() }, { label: 'Lowest', value: lo.toString() }, { label: 'Range', value: hi.minus(lo).toString() }],
      interpretation: `The mean of ${values.length} prices is ${fmt(m, dp)}. Each price has equal weight — use the weighted average when quantities differ.`
    });
  }
};

export const weightedAverage: CalcDef = {
  id: 'weighted-average', name: 'Weighted average price', category: 'math', version: 'weighted-average@1',
  summary: 'Quantity-weighted average of price / quantity pairs.',
  keywords: ['weighted', 'average', 'vwap', 'scale', 'quantity'],
  fields: [{ key: 'pairs', label: 'Price and quantity per line', kind: 'textarea', def: '2350.00 0.50\n2342.50 0.30\n2336.20 0.20', help: 'e.g. “2350 0.5” — price first, quantity second.' }, DP_FIELD],
  compute(v) {
    const r = new Reader(v), dp = dpOf(v);
    const { pairs, bad } = parsePairs(r.text('pairs', 'Pairs', { required: true }));
    if (bad.length) r.error(`Lines ${bad.slice(0, 6).join(', ')} are not “price quantity”.`);
    if (!pairs.length) r.error('Enter at least one price / quantity pair.');
    if (pairs.some(([, q]) => q.lte(0))) r.error('Quantities must be greater than 0.');
    r.row({ label: 'Pairs', value: pairs.map(([p, q]) => `${p} × ${q}`).join('; ').slice(0, 220), unit: `${pairs.length} lines` });
    if (!r.ok) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const pq = sum(pairs.map(([p, q]) => p.times(q))), q = sum(pairs.map(([, x]) => x));
    const w = pq.div(q);
    return done(r, {
      formula: ['Weighted average = Σ(price × quantity) ÷ Σ quantity'],
      steps: [`Σ(price × quantity) = ${pq}`, `Σ quantity = ${q}`, `${pq} ÷ ${q} = ${fmt(w, dp + 2)}`],
      results: [{ label: 'Weighted average price', value: fmt(w, dp) }, { label: 'Total quantity', value: q.toString() }, { label: 'Total value', value: fmt(pq, dp) }],
      interpretation: `Larger quantities pull the average towards their price: ${fmt(w, dp)} across ${pairs.length} fills.`
    });
  }
};

export const compounded: CalcDef = {
  id: 'compounded-change', name: 'Compounded percentage change', category: 'math', version: 'compounded-change@1',
  summary: 'Chain several period returns into one total and the geometric average per period.',
  keywords: ['compound', 'chain', 'geometric', 'returns'],
  fields: [{ key: 'list', label: 'Period changes in % (one per line)', kind: 'textarea', def: '5\n-3\n2.5\n-1' }, DP_FIELD],
  compute(v) {
    const r = new Reader(v), dp = dpOf(v);
    const { values, bad } = parseList(r.text('list', 'Period changes', { required: true }));
    if (bad.length) r.error(`Not numbers: ${bad.slice(0, 5).join(', ')}`);
    if (!values.length) r.error('Enter at least one period change.');
    if (values.some(x => x.lte(-100))) r.error('A period change of −100% or less wipes out the value; compounding stops there.');
    r.row({ label: 'Period changes', value: values.map(x => fmt(x, 4, { sign: true }) + '%').join(', ').slice(0, 220), unit: `${values.length} periods` });
    if (!r.ok) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    let g = ONE; const curve: number[] = [100];
    for (const x of values) { g = g.times(ONE.plus(x.div(HUNDRED))); curve.push(g.times(HUNDRED).toNumber()); }
    const total = g.minus(ONE).times(HUNDRED);
    const geo = g.pow(ONE.div(values.length)).minus(ONE).times(HUNDRED);
    const simple = sum(values);
    return done(r, {
      formula: ['Growth factor = Π (1 + rᵢ ÷ 100)', 'Total % = (factor − 1) × 100', 'Geometric average = factor^(1/n) − 1'],
      steps: [values.map(x => `(1 ${x.gte(0) ? '+' : '−'} ${x.abs().div(100)})`).join(' × ') + ` = ${fmt(g, 8)}`, `(${fmt(g, 8)} − 1) × 100 = ${fmt(total, dp + 2)}%`],
      results: [{ label: 'Compounded change', value: pct(total, dp), tone: toneOf(total) }, { label: 'Geometric average per period', value: pct(geo, dp) }, { label: 'Simple sum (for comparison)', value: pct(simple, dp) }],
      interpretation: `Compounded, the periods give ${fmt(total, 2, { sign: true })}% versus a simple sum of ${fmt(simple, 2, { sign: true })}% — the gap comes from returns acting on a changing base.`,
      chart: { kind: 'line', digits: 2, xLabels: curve.map((_, i) => String(i)), series: [{ label: 'Value (start = 100)', color: '#e0b45c', points: curve }] }
    });
  }
};

export const annualised: CalcDef = {
  id: 'annualised-return', name: 'Annualised return illustration', category: 'math', version: 'annualised-return@1',
  summary: 'Convert a total return over a number of days into a compound annual rate.',
  keywords: ['annual', 'annualised', 'annualized', 'cagr', 'yearly'],
  fields: [
    { key: 'ret', label: 'Total return (%)', kind: 'number', def: '12' },
    { key: 'days', label: 'Length of the period (calendar days)', kind: 'number', def: '180' },
    { key: 'basis', label: 'Days per year', kind: 'select', def: '365', options: [{ value: '365', label: '365 (calendar)' }, { value: '252', label: '252 (trading days)' }], help: 'Use 252 only when “days” counts trading days.' },
    DP_FIELD
  ],
  compute(v) {
    const r = new Reader(v), dp = dpOf(v);
    const R = r.num('ret', 'Total return', { gt: -100, unit: '%' }), n = r.num('days', 'Days', { gt: 0 });
    const basis = r.pick('basis', 'Days per year', ['365', '252'] as const);
    if (!R || !n) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const f = ONE.plus(R.div(HUNDRED)), e = new Dec(basis).div(n);
    const ann = f.pow(e).minus(ONE).times(HUNDRED);
    const simple = R.times(e);
    return done(r, {
      formula: ['Annualised % = ((1 + R ÷ 100)^(days per year ÷ days) − 1) × 100'],
      steps: [`(1 + ${R} ÷ 100)^(${basis} ÷ ${n}) = ${fmt(f.pow(e), 8)}`, `(${fmt(f.pow(e), 8)} − 1) × 100 = ${fmt(ann, dp + 2)}%`],
      results: [{ label: 'Annualised (compound)', value: pct(ann, dp), tone: toneOf(ann) }, { label: 'Simple annualisation', value: pct(simple, dp) }],
      interpretation: `An illustration only: it assumes the same rate repeats for a full year, which past results do not imply.`,
      limitations: ['Short periods magnify annualised figures enormously; treat them as arithmetic, not as an expectation.']
    });
  }
};

export const MATH_CALCS: readonly CalcDef[] = [pctChange, gainLoss, priceDistance, pipsPoints, basisPoints, ratio, averagePrice, weightedAverage, compounded, annualised];
