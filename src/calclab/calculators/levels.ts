/* Fibonacci levels, pivot points and key price levels. Measurements only — a level is arithmetic, not a forecast. */
import { Dec, fmt } from '../decimal.ts';
import { HUNDRED, Reader, done, pct, pending } from '../core.ts';
import { INSTRUMENT_FIELD, quoteSource } from '../market.ts';
import { getSeries } from '../series.ts';
import { parseList } from './math.ts';
import type { Candle } from '../../strategy/types.ts';
import type { CalcCtx, CalcDef, ChartSpec, DataSource, Row, Tone, Values } from '../types.ts';

export const FIB_RATIOS = ['0', '0.236', '0.382', '0.5', '0.618', '0.786', '1', '1.272', '1.618', '2', '2.618'] as const;
export type FibMode = 'retracement' | 'extension' | 'projection' | 'expansion';

/**
 * Fibonacci levels (Decimal).
 *  retracement: 0 at the swing end, 100 at the swing start; ratios > 1 extend past the start.
 *  extension:   0 at the swing start, 100 at the swing end; ratios > 1 extend past the end.
 *  projection:  the A→B swing length projected from the pullback point C (0 = C).
 *  expansion:   the A→B swing length projected from the swing end B (0 = B).
 * `up` = the swing runs low → high.
 */
export function fibLevels(mode: FibMode, high: Dec, low: Dec, up: boolean, c: Dec | null = null, ratios: readonly string[] = FIB_RATIOS): { ratio: Dec; price: Dec }[] {
  const R = high.minus(low);
  const s = up ? 1 : -1;
  return ratios.map(x => {
    const k = new Dec(x);
    let price: Dec;
    if (mode === 'retracement') price = up ? high.minus(R.times(k)) : low.plus(R.times(k));
    else if (mode === 'extension') price = up ? low.plus(R.times(k)) : high.minus(R.times(k));
    else if (mode === 'projection') price = (c as Dec).plus(R.times(k).times(s));
    else price = (up ? high : low).plus(R.times(k).times(s));
    return { ratio: k, price };
  });
}

function refPrice(r: Reader, ctx: CalcCtx, sources: DataSource[]): { ref: Dec | null; how: string } {
  const typed = r.num('ref', 'Reference price', { gt: 0, optional: true });
  if (typed) return { ref: typed, how: 'entered' };
  const sym = r.raw('sym');
  if (sym && ctx.instrument(sym)) {
    const q = ctx.quote(sym); sources.push(quoteSource(sym, q));
    if ((q.state === 'LIVE' || q.state === 'DELAYED') && q.price) return { ref: new Dec(q.price), how: `${q.state} app quote` };
  }
  return { ref: null, how: '' };
}

export const fibonacci: CalcDef = {
  id: 'fibonacci', name: 'Fibonacci levels', category: 'levels', version: 'fibonacci@1',
  summary: 'Retracement, extension, projection and expansion at 0 – 261.8%, with distance and status against a reference price.',
  keywords: ['fibonacci', 'fib', 'retracement', 'extension', 'projection', 'expansion', 'golden'],
  fields: [
    INSTRUMENT_FIELD('XAU/USD', 'Instrument (optional — precision and reference quote)', true),
    { key: 'mode', label: 'Tool', kind: 'select', def: 'retracement', options: [{ value: 'retracement', label: 'Retracement' }, { value: 'extension', label: 'Extension' }, { value: 'projection', label: 'Projection (A-B-C)' }, { value: 'expansion', label: 'Expansion (from B)' }] },
    { key: 'dir', label: 'Swing direction', kind: 'select', def: 'up', options: [{ value: 'up', label: 'Up-swing (low → high)' }, { value: 'down', label: 'Down-swing (high → low)' }] },
    { key: 'high', label: 'Swing high', kind: 'number', def: '2400.00' },
    { key: 'low', label: 'Swing low', kind: 'number', def: '2300.00' },
    { key: 'c', label: 'Point C (pullback end)', kind: 'number', def: '2350.00', showIf: v => v.mode === 'projection' },
    { key: 'ref', label: 'Reference price (optional)', kind: 'number', def: '', placeholder: 'blank = latest app quote if LIVE/DELAYED' }
  ],
  compute(v, ctx) {
    const r = new Reader(v);
    const sym = r.raw('sym');
    const inst = sym ? ctx.instrument(sym) : null;
    if (inst) r.row({ label: 'Instrument', value: inst.symbol });
    const mode = r.pick('mode', 'Tool', ['retracement', 'extension', 'projection', 'expansion'] as const);
    const up = r.pick('dir', 'Swing', ['up', 'down'] as const) === 'up';
    const high = r.num('high', 'Swing high', { gt: 0 }), low = r.num('low', 'Swing low', { gt: 0 });
    const c = mode === 'projection' ? r.num('c', 'Point C', { gt: 0 }) : null;
    if (high && low && !high.gt(low)) r.error('The swing high must be above the swing low.');
    if (mode === 'projection' && c && high && low && (c.gt(high) || c.lt(low))) r.error('Point C should lie inside the A–B swing (between the low and the high).');
    const sources: DataSource[] = [];
    const { ref, how } = refPrice(r, ctx, sources);
    if (!r.ok || !high || !low || (mode === 'projection' && !c)) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const digits = inst ? inst.digits : Math.max(high.decimalPlaces(), low.decimalPlaces(), 2);
    const lv = fibLevels(mode, high, low, up, c);
    const R = high.minus(low);
    const rows = lv.map(x => {
      const d = ref ? x.price.minus(ref) : null;
      const status = !ref ? 'N/A' : d!.abs().lte(R.times('0.005')) ? 'AT LEVEL' : d!.gt(0) ? 'ABOVE PRICE' : 'BELOW PRICE';
      return { ...x, d, status };
    });
    const near = ref ? rows.reduce((a, b) => (b.d!.abs().lt(a.d!.abs()) ? b : a)) : null;
    const tone = (k: Dec): Tone => (k.eq(0) || k.eq(1) ? 'gold' : k.gt(1) ? 'neutral' : 'muted');
    const chart: ChartSpec = { kind: 'levels', digits, levels: rows.map(x => ({ label: `${fmt(x.ratio.times(100), 1)}%`, price: x.price.toNumber(), tone: tone(x.ratio) })), ref: ref ? ref.toNumber() : null };
    const formula = {
      retracement: [up ? 'Level = High − (High − Low) × ratio' : 'Level = Low + (High − Low) × ratio'],
      extension: [up ? 'Level = Low + (High − Low) × ratio' : 'Level = High − (High − Low) × ratio'],
      projection: [`Level = C ${up ? '+' : '−'} (High − Low) × ratio`],
      expansion: [`Level = ${up ? 'High +' : 'Low −'} (High − Low) × ratio`]
    }[mode];
    const results: Row[] = [
      ...(near ? [{ label: 'Nearest level', value: `${fmt(near.ratio.times(100), 1)}% @ ${fmt(near.price, digits)}`, tone: 'gold' as const, note: `${fmt(near.d!, digits, { sign: true })} from ${how} price` }] : [{ label: 'Swing range', value: fmt(R, digits), tone: 'gold' as const }]),
      { label: 'Swing range', value: fmt(R, digits), unit: pct(R.div(low).times(HUNDRED), 2, false) + ' of low' }
    ];
    return done(r, {
      instrument: inst?.symbol ?? null,
      formula: [...formula, 'Distance = Level − Reference; % distance = Distance ÷ Reference × 100', 'Ratios: 0, 23.6, 38.2, 50, 61.8, 78.6, 100, 127.2, 161.8, 200, 261.8 %'],
      steps: [`Range = ${high} − ${low} = ${R}`, ...rows.slice(1, 5).map(x => `${fmt(x.ratio.times(100), 1)}%: ${fmt(x.price, digits + 2)}`), '…'],
      results,
      table: { head: ['Level', 'Price', 'Distance', '% distance', 'Status'], rows: rows.map(x => [`${fmt(x.ratio.times(100), 1)}%`, fmt(x.price, digits), x.d ? fmt(x.d, digits, { sign: true }) : 'N/A', x.d && ref ? pct(x.d.div(ref).times(HUNDRED), 3) : 'N/A', x.status]) },
      interpretation: near ? `The reference price ${fmt(ref!, digits)} is nearest the ${fmt(near.ratio.times(100), 1)}% level. Fibonacci levels are reference measurements of the swing you entered; price is not obliged to react at any of them.` : 'Enter a reference price (or choose an instrument with a LIVE/DELAYED quote) to see distances and status.',
      missing: ref ? [] : ['No reference price: distances and status are N/A.'],
      assumptions: [`Swing ${up ? 'low → high' : 'high → low'} as entered; the result depends entirely on which swing is chosen.`],
      chart, sources
    });
  }
};

export type PivotMethod = 'standard' | 'fibonacci' | 'woodie' | 'camarilla';
/** Pivot levels from the prior period's high, low and close (Decimal). */
export function pivots(method: PivotMethod, H: Dec, L: Dec, C: Dec): { label: string; price: Dec }[] {
  const R = H.minus(L);
  if (method === 'camarilla') {
    const k = (n: string, d: number) => R.times(n).div(d);
    return [
      { label: 'R4', price: C.plus(k('1.1', 2)) }, { label: 'R3', price: C.plus(k('1.1', 4)) }, { label: 'R2', price: C.plus(k('1.1', 6)) }, { label: 'R1', price: C.plus(k('1.1', 12)) },
      { label: 'P', price: H.plus(L).plus(C).div(3) },
      { label: 'S1', price: C.minus(k('1.1', 12)) }, { label: 'S2', price: C.minus(k('1.1', 6)) }, { label: 'S3', price: C.minus(k('1.1', 4)) }, { label: 'S4', price: C.minus(k('1.1', 2)) }
    ];
  }
  if (method === 'woodie') {
    const P = H.plus(L).plus(C.times(2)).div(4);
    return [{ label: 'R2', price: P.plus(R) }, { label: 'R1', price: P.times(2).minus(L) }, { label: 'P', price: P }, { label: 'S1', price: P.times(2).minus(H) }, { label: 'S2', price: P.minus(R) }];
  }
  const P = H.plus(L).plus(C).div(3);
  if (method === 'fibonacci') {
    return [
      { label: 'R3', price: P.plus(R) }, { label: 'R2', price: P.plus(R.times('0.618')) }, { label: 'R1', price: P.plus(R.times('0.382')) }, { label: 'P', price: P },
      { label: 'S1', price: P.minus(R.times('0.382')) }, { label: 'S2', price: P.minus(R.times('0.618')) }, { label: 'S3', price: P.minus(R) }
    ];
  }
  return [
    { label: 'R3', price: H.plus(P.minus(L).times(2)) }, { label: 'R2', price: P.plus(R) }, { label: 'R1', price: P.times(2).minus(L) }, { label: 'P', price: P },
    { label: 'S1', price: P.times(2).minus(H) }, { label: 'S2', price: P.minus(R) }, { label: 'S3', price: L.minus(H.minus(P).times(2)) }
  ];
}
const PIVOT_FORMULA: Record<PivotMethod, string[]> = {
  standard: ['P = (H + L + C) ÷ 3', 'R1 = 2P − L, S1 = 2P − H', 'R2 = P + (H − L), S2 = P − (H − L)', 'R3 = H + 2(P − L), S3 = L − 2(H − P)'],
  fibonacci: ['P = (H + L + C) ÷ 3', 'R1/S1 = P ± 0.382 × (H − L)', 'R2/S2 = P ± 0.618 × (H − L)', 'R3/S3 = P ± 1.000 × (H − L)'],
  woodie: ['P = (H + L + 2C) ÷ 4', 'R1 = 2P − L, S1 = 2P − H', 'R2 = P + (H − L), S2 = P − (H − L)'],
  camarilla: ['R1..R4 = C + (H − L) × 1.1 ÷ 12, 6, 4, 2', 'S1..S4 = C − (H − L) × 1.1 ÷ 12, 6, 4, 2', 'P = (H + L + C) ÷ 3 (reference)']
};

const WEEK = 7 * 86400;
/** Monday 00:00 UTC (seconds) of the week containing `sec`. */
export const weekStart = (sec: number) => { const d = Math.floor(sec / 86400); const dow = (d + 3) % 7; return (d - dow) * 86400; };
/** High / low / close of the last complete UTC week (Mon–Sun) of closed D1 candles before the current week. */
export function prevWeek(d1: readonly Candle[], nowSec: number): { h: number; l: number; c: number; from: number; n: number } | null {
  const end = weekStart(nowSec), start = end - WEEK;
  const w = d1.filter(x => x.t >= start && x.t < end);
  if (!w.length) return null;
  return { h: Math.max(...w.map(x => x.h)), l: Math.min(...w.map(x => x.l)), c: (w[w.length - 1] as Candle).c, from: start, n: w.length };
}

function hlcFrom(r: Reader, ctx: CalcCtx): { H: Dec; L: Dec; C: Dec; label: string; source: DataSource | null; warn: string[] } | 'pending' | null {
  const src = r.pick('src', 'Prior period', ['manual', 'day', 'week'] as const, x => ({ manual: 'entered manually', day: 'previous closed day (D1)', week: 'previous complete week (from D1)' })[x]);
  if (src === 'manual') {
    const H = r.num('h', 'Prior high', { gt: 0 }), L = r.num('l', 'Prior low', { gt: 0 }), C = r.num('c', 'Prior close', { gt: 0 });
    if (H && L && C && (H.lt(L) || C.gt(H) || C.lt(L))) r.error('The prior close must lie between the prior low and high, and the high must be ≥ the low.');
    return H && L && C ? { H, L, C, label: 'entered', source: null, warn: [] } : null;
  }
  const g = getSeries(r, ctx, r.raw('sym'), 'D1', src === 'week' ? 8 : 1);
  if (g.kind === 'pending') return 'pending';
  if (g.kind === 'error') return null;
  if (src === 'day') {
    const d = g.candles[g.candles.length - 1] as Candle;
    return { H: new Dec(d.h), L: new Dec(d.l), C: new Dec(d.c), label: `D1 candle ${new Date(d.t * 1000).toISOString().slice(0, 10)}`, source: g.source, warn: [...g.warnings] };
  }
  const w = prevWeek(g.candles, Math.floor(ctx.now / 1000));
  if (!w) { r.error('No closed D1 candles fall in the previous UTC week.'); return null; }
  return { H: new Dec(w.h), L: new Dec(w.l), C: new Dec(w.c), label: `week of ${new Date(w.from * 1000).toISOString().slice(0, 10)} (${w.n} D1 candles)`, source: g.source, warn: [...g.warnings, ...(w.n < 5 ? [`Only ${w.n} daily candles in that week (holiday or closure).`] : [])] };
}

const SRC_FIELD = { key: 'src', label: 'Prior period', kind: 'select' as const, def: 'manual', options: [{ value: 'manual', label: 'Enter high / low / close' }, { value: 'day', label: 'Previous day (closed D1 candle)' }, { value: 'week', label: 'Previous week (from closed D1)' }] };
const HLC_FIELDS = [
  { key: 'h', label: 'Prior high', kind: 'number' as const, def: '2368.40', showIf: (v: Values) => v.src === 'manual' },
  { key: 'l', label: 'Prior low', kind: 'number' as const, def: '2331.10', showIf: (v: Values) => v.src === 'manual' },
  { key: 'c', label: 'Prior close', kind: 'number' as const, def: '2355.70', showIf: (v: Values) => v.src === 'manual' }
];

export const pivotPoints: CalcDef = {
  id: 'pivots', name: 'Pivot points', category: 'levels', version: 'pivots@1',
  summary: 'Standard, Fibonacci, Woodie’s and Camarilla pivots from an entered or a closed prior day / week.',
  keywords: ['pivot', 'pivots', 'camarilla', 'woodie', 'support', 'resistance', 'pdh', 'pdl'],
  fields: [INSTRUMENT_FIELD('XAU/USD', 'Instrument (needed for the candle options)', true), { key: 'method', label: 'Method', kind: 'select', def: 'standard', options: [{ value: 'standard', label: 'Standard (floor)' }, { value: 'fibonacci', label: 'Fibonacci' }, { value: 'woodie', label: 'Woodie’s' }, { value: 'camarilla', label: 'Camarilla' }] }, SRC_FIELD, ...HLC_FIELDS, { key: 'ref', label: 'Reference price (optional)', kind: 'number', def: '' }],
  needs: v => (v.src && v.src !== 'manual' && v.sym ? [{ symbol: v.sym, tf: 'D1' as const }] : []),
  compute(v, ctx) {
    const r = new Reader(v);
    const method = r.pick('method', 'Method', ['standard', 'fibonacci', 'woodie', 'camarilla'] as const);
    const hlc = hlcFrom(r, ctx);
    if (hlc === 'pending') return pending(r, PIVOT_FORMULA[method], 'Loading the closed D1 candles…');
    const sources: DataSource[] = [];
    const { ref, how } = refPrice(r, ctx, sources);
    if (!r.ok || !hlc) return done(r, { formula: PIVOT_FORMULA[method], steps: [], results: [], interpretation: '' });
    if (hlc.source) sources.unshift(hlc.source);
    const inst = ctx.instrument(r.raw('sym'));
    const digits = inst ? inst.digits : 2;
    const lv = pivots(method, hlc.H, hlc.L, hlc.C);
    const P = lv.find(x => x.label === 'P')!.price;
    const above = ref ? lv.filter(x => x.price.gt(ref)).sort((a, b) => a.price.cmp(b.price))[0] : undefined;
    const below = ref ? lv.filter(x => x.price.lte(ref)).sort((a, b) => b.price.cmp(a.price))[0] : undefined;
    return done(r, {
      instrument: inst?.symbol ?? null, tf: hlc.source ? 'D1' : null,
      formula: PIVOT_FORMULA[method],
      steps: [`H = ${hlc.H}, L = ${hlc.L}, C = ${hlc.C} (${hlc.label})`, `H − L = ${hlc.H.minus(hlc.L)}`, `P = ${fmt(P, digits + 3)}`],
      results: [
        { label: 'Pivot (P)', value: fmt(P, digits), tone: 'gold' },
        { label: 'Nearest level above', value: above ? `${above.label} ${fmt(above.price, digits)}` : 'N/A', note: above && ref ? `+${fmt(above.price.minus(ref), digits)}` : undefined },
        { label: 'Nearest level below', value: below ? `${below.label} ${fmt(below.price, digits)}` : 'N/A', note: below && ref ? fmt(below.price.minus(ref), digits, { sign: true }) : undefined },
        { label: 'Prior range (H − L)', value: fmt(hlc.H.minus(hlc.L), digits) }
      ],
      table: { head: ['Level', 'Price', 'Distance from reference'], rows: lv.map(x => [x.label, fmt(x.price, digits), ref ? fmt(x.price.minus(ref), digits, { sign: true }) : 'N/A']) },
      interpretation: ref ? `Reference ${fmt(ref, digits)} (${how}) is ${ref.gt(P) ? 'above' : ref.lt(P) ? 'below' : 'at'} the ${method} pivot.` : `The ${method} pivot is ${fmt(P, digits)}.` + ' Pivots are formula levels from the prior period; they are not predictions.',
      missing: ref ? [] : ['No reference price: nearest levels are N/A.'],
      limitations: hlc.warn,
      assumptions: method === 'woodie' ? ['Woodie’s variant P = (H + L + 2C) ÷ 4 (some platforms use the current open instead of the prior close).'] : [],
      chart: { kind: 'levels', digits, levels: lv.map(x => ({ label: x.label, price: x.price.toNumber(), tone: x.label === 'P' ? 'gold' as const : x.label.startsWith('R') ? 'bear' as const : 'bull' as const })), ref: ref ? ref.toNumber() : null },
      sources
    });
  }
};

export const keyLevels: CalcDef = {
  id: 'key-levels', name: 'Key levels & custom zones', category: 'levels', version: 'key-levels@1',
  summary: 'Previous day / week high and low (PDH/PDL, PWH/PWL) from closed D1 candles, plus your own zones, with distances from a reference price.',
  keywords: ['pdh', 'pdl', 'pwh', 'pwl', 'zones', 'support', 'resistance', 'levels'],
  fields: [
    INSTRUMENT_FIELD('XAU/USD', 'Instrument'),
    { key: 'zones', label: 'Custom zones (one per line: label low high, or label price)', kind: 'textarea', def: 'Demand 2320 2326\nSupply 2394 2401\nRound 2400' },
    { key: 'ref', label: 'Reference price (optional)', kind: 'number', def: '' }
  ],
  needs: v => (v.sym ? [{ symbol: v.sym, tf: 'D1' as const }] : []),
  compute(v, ctx) {
    const r = new Reader(v);
    const g = getSeries(r, ctx, r.raw('sym'), 'D1', 8);
    const sources: DataSource[] = [];
    const { ref, how } = refPrice(r, ctx, sources);
    const zones: { label: string; lo: Dec; hi: Dec }[] = [];
    r.raw('zones').split(/\n+/).map(s => s.trim()).filter(Boolean).forEach((line, i) => {
      const parts = line.split(/[\s,;\t]+/);
      const nums = parts.map(p => parseList(p).values[0] ?? null);
      const idx = nums.findIndex(x => x !== null);
      const label = (idx > 0 ? parts.slice(0, idx).join(' ') : `Zone ${i + 1}`).slice(0, 30);
      const vals = nums.slice(Math.max(0, idx)).filter((x): x is Dec => x !== null);
      if (!vals.length || vals.length > 2 || vals.some(x => x.lte(0))) { r.error(`Zone line ${i + 1} is not “label low high” or “label price”.`); return; }
      const lo = Dec.min(...vals), hi = Dec.max(...vals);
      zones.push({ label, lo, hi });
    });
    if (zones.length > 30) r.error('At most 30 custom zones.');
    if (g.kind === 'pending') return pending(r, [], g.why, [g.source]);
    if (!r.ok || g.kind !== 'ok') return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    sources.unshift(g.source);
    const inst = ctx.instrument(r.raw('sym'));
    const digits = inst ? inst.digits : 2;
    const d = g.candles[g.candles.length - 1] as Candle;
    const w = prevWeek(g.candles, Math.floor(ctx.now / 1000));
    const levels: { label: string; lo: Dec; hi: Dec; kind: string }[] = [
      { label: 'PDH', lo: new Dec(d.h), hi: new Dec(d.h), kind: 'previous day' }, { label: 'PDL', lo: new Dec(d.l), hi: new Dec(d.l), kind: 'previous day' },
      ...(w ? [{ label: 'PWH', lo: new Dec(w.h), hi: new Dec(w.h), kind: 'previous week' }, { label: 'PWL', lo: new Dec(w.l), hi: new Dec(w.l), kind: 'previous week' }] : []),
      ...zones.map(z => ({ ...z, kind: 'custom' }))
    ];
    const dist = (l: { lo: Dec; hi: Dec }) => (!ref ? null : ref.lt(l.lo) ? l.lo.minus(ref) : ref.gt(l.hi) ? l.hi.minus(ref) : new Dec(0));
    const status = (l: { lo: Dec; hi: Dec }) => (!ref ? 'N/A' : ref.lt(l.lo) ? 'ABOVE PRICE' : ref.gt(l.hi) ? 'BELOW PRICE' : 'PRICE INSIDE');
    return done(r, {
      instrument: inst?.symbol ?? null, tf: 'D1',
      formula: ['PDH / PDL = high / low of the last closed D1 candle', 'PWH / PWL = highest high / lowest low of the closed D1 candles of the previous UTC week (Mon–Sun)', 'Distance = nearest zone edge − reference (0 when inside)'],
      steps: [`Last closed D1: ${new Date(d.t * 1000).toISOString().slice(0, 10)} H ${d.h} L ${d.l}`, w ? `Previous week from ${new Date(w.from * 1000).toISOString().slice(0, 10)}: H ${w.h} L ${w.l} (${w.n} candles)` : 'Previous week: no closed D1 candles in that week.'],
      results: [
        { label: 'PDH / PDL', value: `${fmt(d.h, digits)} / ${fmt(d.l, digits)}`, tone: 'gold' },
        { label: 'PWH / PWL', value: w ? `${fmt(w.h, digits)} / ${fmt(w.l, digits)}` : 'UNAVAILABLE' },
        { label: 'Reference', value: ref ? fmt(ref, digits) : 'N/A', unit: how }
      ],
      table: { head: ['Level', 'Type', 'Price / zone', 'Distance', '% distance', 'Status'], rows: levels.map(l => { const x = dist(l); return [l.label, l.kind, l.lo.eq(l.hi) ? fmt(l.lo, digits) : `${fmt(l.lo, digits)} – ${fmt(l.hi, digits)}`, x ? fmt(x, digits, { sign: true }) : 'N/A', x && ref ? pct(x.div(ref).times(HUNDRED), 3) : 'N/A', status(l)]; }) },
      interpretation: 'Distances are measurements from the reference price to each level; whether a level matters is a judgement the data does not make.',
      missing: ref ? [] : ['No reference price: distances and status are N/A.'],
      limitations: [...g.warnings],
      chart: { kind: 'levels', digits, levels: levels.flatMap(l => (l.lo.eq(l.hi) ? [{ label: l.label, price: l.lo.toNumber(), tone: (l.kind === 'custom' ? 'neutral' : 'gold') as Tone }] : [{ label: `${l.label} hi`, price: l.hi.toNumber(), tone: 'neutral' as Tone }, { label: `${l.label} lo`, price: l.lo.toNumber(), tone: 'neutral' as Tone }])), ref: ref ? ref.toNumber() : null, bars: g.candles.slice(-30) },
      sources
    });
  }
};

export const LEVEL_CALCS: readonly CalcDef[] = [fibonacci, pivotPoints, keyLevels];
