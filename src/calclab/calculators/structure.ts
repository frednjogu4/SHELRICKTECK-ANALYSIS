/* Market structure measurements (swings, HH/HL/LH/LL, BOS, CHOCH, ranges, displacement) — measurements first, interpretation separate. */
import * as cd from '../../chartdesk/indicators.ts';
import { MS_TF } from '../../marketstate/types.ts';
import type { Candle } from '../../strategy/types.ts';
import { fmt } from '../decimal.ts';
import { Reader, done, pending } from '../core.ts';
import { INSTRUMENT_FIELD } from '../market.ts';
import { TF_FIELD, getSeries, isTf, needsSymTf } from '../series.ts';
import { findSwings, labelSequence, structureEvents } from '../structure.ts';
import { parseList } from './math.ts';
import type { CalcDef, Row, Tone } from '../types.ts';

const iso = (t: number) => new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16);

export const marketStructure: CalcDef = {
  id: 'structure', name: 'Market structure measurements', category: 'structure', version: 'structure@1',
  summary: 'Fractal swing points, HH / HL / LH / LL, BOS and CHOCH on closes, swing range, distances and displacement from closed candles — or label your own swing sequence.',
  keywords: ['structure', 'swing', 'hh', 'hl', 'lh', 'll', 'bos', 'choch', 'break of structure', 'displacement'],
  fields: [
    { key: 'src', label: 'Input', kind: 'select', def: 'candles', options: [{ value: 'candles', label: 'Closed candles (validated)' }, { value: 'manual', label: 'Manual swing sequence' }] },
    { ...INSTRUMENT_FIELD('XAU/USD'), showIf: v => v.src !== 'manual' },
    { ...TF_FIELD('H1'), showIf: v => v.src !== 'manual' },
    { key: 'k', label: 'Swing strength (candles each side)', kind: 'number', def: '3', showIf: v => v.src !== 'manual' },
    { key: 'seq', label: 'Swing prices in order (alternating high / low)', kind: 'textarea', def: '2310\n2352\n2328\n2371\n2345\n2398', showIf: v => v.src === 'manual' },
    { key: 'first', label: 'First swing is a', kind: 'select', def: 'low', options: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }], showIf: v => v.src === 'manual' }
  ],
  needs: v => needsSymTf(v, x => x.src !== 'manual'),
  compute(v, ctx) {
    const r = new Reader(v);
    const src = r.pick('src', 'Input', ['candles', 'manual'] as const);
    if (src === 'manual') {
      const { values, bad } = parseList(r.text('seq', 'Swing prices', { required: true }));
      const first = r.pick('first', 'First swing', ['low', 'high'] as const);
      if (bad.length) r.error(`Not numbers: ${bad.slice(0, 4).join(', ')}`);
      if (values.length < 3) r.error('Enter at least three swing prices.');
      if (values.length > 60) r.error('At most 60 swing prices.');
      const nums = values.map(x => x.toNumber());
      const seq = labelSequence(nums, first === 'high');
      for (let i = 1; i < seq.length; i++) { const a = seq[i - 1]!, b = seq[i]!; if ((b.kind === 'H' && b.price <= a.price) || (b.kind === 'L' && b.price >= a.price)) { r.error(`Swing ${i + 1} (${b.kind === 'H' ? 'high' : 'low'} ${b.price}) must be ${b.kind === 'H' ? 'above' : 'below'} the previous ${a.kind === 'H' ? 'high' : 'low'} ${a.price}.`); break; } }
      r.row({ label: 'Sequence', value: nums.join(' → ').slice(0, 220) });
      if (!r.ok) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
      const legs = seq.slice(1).map((s, i) => s.price - seq[i]!.price);
      const hs = seq.filter(s => s.kind === 'H'), ls = seq.filter(s => s.kind === 'L');
      const lastH = hs.at(-1)!, lastL = ls.at(-1)!;
      const hhhl = seq.slice(-4).every(s => s.label === 'HH' || s.label === 'HL' || s.label === 'H' || s.label === 'L');
      const lhll = seq.slice(-4).every(s => s.label === 'LH' || s.label === 'LL' || s.label === 'H' || s.label === 'L');
      return done(r, {
        formula: ['High vs previous high: HH (higher) / LH (lower) / EH (equal)', 'Low vs previous low: HL / LL / EL', 'Leg = next swing − swing'],
        steps: seq.map((s, i) => `${i + 1}. ${s.kind === 'H' ? 'High' : 'Low'} ${s.price} → ${s.label}`),
        results: [
          { label: 'Latest labels', value: seq.slice(-4).map(s => s.label).join(' · '), tone: 'gold' },
          { label: 'Swing range (last high − last low)', value: fmt(lastH.price - lastL.price, 5) },
          { label: 'Average leg', value: fmt(legs.reduce((a, x) => a + Math.abs(x), 0) / legs.length, 5) },
          { label: 'Largest leg', value: fmt(legs.reduce((a, x) => (Math.abs(x) > Math.abs(a) ? x : a), 0), 5, { sign: true }) }
        ],
        table: { head: ['#', 'Type', 'Price', 'Label', 'Leg from previous'], rows: seq.map((s, i) => [String(i + 1), s.kind === 'H' ? 'High' : 'Low', String(s.price), s.label, i ? fmt(legs[i - 1]!, 5, { sign: true }) : '—']) },
        interpretation: `Interpretation (rule-based, separate from the measurements): the last four swings ${hhhl ? 'form higher highs and higher lows' : lhll ? 'form lower highs and lower lows' : 'are mixed'}.`,
        assumptions: ['The swings are as entered; BOS / CHOCH need closes and are measured only in candle mode.'],
        chart: { kind: 'levels', digits: 2, levels: seq.slice(-8).map((s, i) => ({ label: `${s.label} ${i + 1}`, price: s.price, tone: (s.kind === 'H' ? 'bear' : 'bull') as Tone })) }
      });
    }
    const sym = r.raw('sym'), tf = r.raw('tf');
    if (!isTf(tf)) r.error('Choose a timeframe.');
    const k = r.int('k', 'Swing strength', 1, 10);
    if (!r.ok || !isTf(tf) || k === null) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const g = getSeries(r, ctx, sym, tf, Math.max(4 * k + 20, 50));
    if (g.kind === 'pending') return pending(r, [], g.why, [g.source]);
    if (g.kind === 'error') return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const b = g.candles, inst = ctx.instrument(sym)!, dp = inst.digits;
    const sw = findSwings(b, k);
    const { events, trend } = structureEvents(b, sw, k);
    const last = b[b.length - 1] as Candle;
    const lastH = [...sw].reverse().find(s => s.kind === 'H'), lastL = [...sw].reverse().find(s => s.kind === 'L');
    const atr = cd.atr(b, 14);
    /* displacement: the largest body relative to ATR among the last 20 closed candles */
    let disp: { i: number; x: number } | null = null;
    for (let i = Math.max(15, b.length - 20); i < b.length; i++) { const a = atr[i]; if (!a) continue; const x = Math.abs((b[i] as Candle).c - (b[i] as Candle).o) / a; if (!disp || x > disp.x) disp = { i, x }; }
    const ev = events.at(-1);
    const results: Row[] = [
      { label: 'Latest event', value: ev ? `${ev.kind} ${ev.dir}` : 'None detected', tone: ev ? (ev.dir === 'UP' ? 'bull' : 'bear') : 'muted', note: ev ? `close ${fmt(ev.close, dp)} beyond ${fmt(ev.level, dp)} · ${iso(ev.t)} UTC` : undefined },
      { label: 'Last swing high', value: lastH ? `${fmt(lastH.price, dp)} (${lastH.label})` : 'N/A', note: lastH ? `${fmt(lastH.price - last.c, dp, { sign: true })} from close` : undefined },
      { label: 'Last swing low', value: lastL ? `${fmt(lastL.price, dp)} (${lastL.label})` : 'N/A', note: lastL ? `${fmt(lastL.price - last.c, dp, { sign: true })} from close` : undefined },
      { label: 'Swing range', value: lastH && lastL ? fmt(lastH.price - lastL.price, dp) : 'N/A' },
      { label: 'Displacement (largest body ÷ ATR, last 20)', value: disp ? `${fmt(disp.x, 2)} × ATR` : 'N/A', note: disp ? iso((b[disp.i] as Candle).t) + ' UTC' : undefined },
      { label: 'Swings / events found', value: `${sw.length} / ${events.length}` }
    ];
    const from = Math.max(0, b.length - 90);
    return done(r, {
      instrument: sym, tf,
      formula: [`Swing high: high greater than the ${k} highs on each side (swing low likewise); confirmed after ${k} later closes`, 'HH/LH/EH: swing high vs previous swing high; HL/LL/EL likewise', 'BOS: close beyond the latest unbroken swing with the structure; CHOCH: against it', 'Displacement = |close − open| ÷ ATR(14)'],
      steps: [`${b.length} closed ${MS_TF[tf].label} candles; newest ${iso(last.t)} UTC close ${last.c}`, `${sw.length} swing points, ${events.length} BOS/CHOCH events`],
      results,
      table: { head: ['Time (UTC)', 'Swing', 'Price', 'Label'], rows: sw.slice(-12).reverse().map(s => [iso(s.t), s.kind === 'H' ? 'High' : 'Low', fmt(s.price, dp), s.label]) },
      interpretation: `Interpretation (rule-based, separate from the measurements): structure on ${MS_TF[tf].label} reads ${trend === 'UP' ? 'bullish — the latest break was upward' : trend === 'DOWN' ? 'bearish — the latest break was downward' : 'undetermined — no break yet'}. Swing settings change the result; this is not a trading signal.`,
      limitations: [...g.warnings, `The newest ${k} candles cannot confirm a swing yet.`],
      chart: { kind: 'levels', digits: dp, bars: b.slice(from), levels: [...(lastH ? [{ label: `Swing high (${lastH.label})`, price: lastH.price, tone: 'bear' as Tone }] : []), ...(lastL ? [{ label: `Swing low (${lastL.label})`, price: lastL.price, tone: 'bull' as Tone }] : []), ...(ev ? [{ label: `${ev.kind} level`, price: ev.level, tone: 'gold' as Tone }] : [])], ref: last.c },
      sources: [g.source]
    });
  }
};

export const STRUCTURE_CALCS: readonly CalcDef[] = [marketStructure];
