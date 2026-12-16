/* Market volatility measurements from closed candles. Descriptions of the past only. */
import * as cd from '../../chartdesk/indicators.ts';
import { MS_TF, MS_TFS, type MsTf } from '../../marketstate/types.ts';
import type { Candle } from '../../strategy/types.ts';
import { fmt } from '../decimal.ts';
import { Reader, done, pending } from '../core.ts';
import { historicalVol, periodsPerYear, stdev } from '../indicators.ts';
import { INSTRUMENT_FIELD } from '../market.ts';
import { TF_FIELD, getSeries, isTf, needsSymTf, seriesSource } from '../series.ts';
import type { CalcDef, DataSource, Row, Tone } from '../types.ts';

const at = (l: readonly (number | null)[], i: number) => (i >= 0 && i < l.length ? l[i] ?? null : null);
/** Percentile rank (0–100) of the last value among the last `n` non-null values. */
export function pctRank(l: readonly (number | null)[], n: number): number | null {
  const xs = l.slice(-n).filter((x): x is number => x !== null);
  const last = xs[xs.length - 1];
  if (xs.length < 20 || last === undefined) return null;
  return (100 * xs.filter(x => x <= last).length) / xs.length;
}
export function regimeOf(ratio: number | null): { word: string; tone: Tone } {
  if (ratio === null) return { word: 'UNKNOWN', tone: 'muted' };
  return ratio >= 1.25 ? { word: 'EXPANDING', tone: 'warn' } : ratio <= 0.8 ? { word: 'CONTRACTING', tone: 'neutral' } : { word: 'STABLE', tone: 'muted' };
}

export const volProfile: CalcDef = {
  id: 'vol-profile', name: 'Volatility profile', category: 'volatility', version: 'vol-profile@1',
  summary: 'ATR, ATR %, average range, standard deviation, historical volatility and Bollinger width on one timeframe, with expansion / contraction.',
  keywords: ['volatility', 'atr', 'range', 'hv', 'bollinger width', 'expansion', 'contraction'],
  fields: [INSTRUMENT_FIELD('XAU/USD'), TF_FIELD('H1'), { key: 'n', label: 'Period', kind: 'number', def: '14' }, { key: 'fast', label: 'Short window (expansion test)', kind: 'number', def: '5', advanced: true }],
  needs: v => needsSymTf(v),
  compute(v, ctx) {
    const r = new Reader(v);
    const tf = r.raw('tf'); if (!isTf(tf)) r.error('Choose a timeframe.');
    const n = r.int('n', 'Period', 2, 200), fast = r.int('fast', 'Short window', 1, 50);
    if (n !== null && fast !== null && fast >= n) r.error('The short window must be shorter than the period.');
    if (!r.ok || n === null || fast === null || !isTf(tf)) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const g = getSeries(r, ctx, r.raw('sym'), tf, Math.max(2 * n + 2, 40));
    if (g.kind === 'pending') return pending(r, [], g.why, [g.source]);
    if (g.kind === 'error') return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const b = g.candles, c = b.map(x => x.c), i = b.length - 1;
    const inst = ctx.instrument(r.raw('sym'))!;
    const dp = inst.digits;
    const atrN = cd.atr(b, n), atrF = cd.atr(b, fast);
    const ar = cd.avgRange(b, n);
    const sd = stdev(c, n);
    const hv = historicalVol(c, n, periodsPerYear(MS_TF[tf].sec, inst.category === 'crypto' || inst.category === 'synthetics'));
    const bb = cd.bollinger(c, 20, 2);
    const width = bb.mid.map((m, k) => (m && bb.upper[k] !== null ? (100 * ((bb.upper[k] as number) - (bb.lower[k] as number))) / m : null));
    const a = at(atrN, i)!, af = at(atrF, i)!, last = b[i] as Candle;
    const ratio = a > 0 ? af / a : null;
    const reg = regimeOf(ratio);
    const wRank = pctRank(width, 120);
    const from = Math.max(0, b.length - 140);
    return done(r, {
      instrument: inst.symbol, tf,
      formula: ['ATR = Wilder RMA of true range; ATR% = ATR ÷ Close × 100', 'Average range = SMA(H − L, n)', 'σ = population stdev of closes over n', 'HV = sample σ of log returns × √(periods per year) × 100', 'BB width % = (Upper − Lower) ÷ Middle × 100 (20, 2σ)', `Expansion ratio = ATR(${fast}) ÷ ATR(${n}); ≥ 1.25 expanding, ≤ 0.80 contracting`],
      steps: [`${b.length} closed ${MS_TF[tf].label} candles`, `ATR(${n}) = ${fmt(a, dp + 1)}, ATR(${fast}) = ${fmt(af, dp + 1)}`, ratio !== null ? `${fmt(af, dp + 1)} ÷ ${fmt(a, dp + 1)} = ${fmt(ratio, 3)}` : 'ratio N/A'],
      results: [
        { label: 'Regime', value: reg.word, tone: reg.tone, note: ratio !== null ? `expansion ratio ${fmt(ratio, 2)}` : undefined },
        { label: `ATR ${n}`, value: fmt(a, dp), unit: `${fmt((100 * a) / last.c, 3)}% of price` },
        { label: `Average range ${n}`, value: fmt(at(ar, i), dp) },
        { label: 'Last candle range', value: fmt(last.h - last.l, dp), unit: a > 0 ? `${fmt((last.h - last.l) / a, 2)} × ATR` : undefined },
        { label: `Std. deviation ${n}`, value: fmt(at(sd, i), dp + 1) },
        { label: `Historical volatility ${n}`, value: fmt(at(hv, i), 2), unit: '% / year' },
        { label: 'Bollinger width', value: fmt(at(width, i), 3), unit: '%', note: wRank !== null ? `percentile ${fmt(wRank, 0)} of the last 120 candles` : undefined }
      ],
      interpretation: `Volatility is ${reg.word.toLowerCase()} on ${MS_TF[tf].label}: recent candles average ${ratio !== null ? fmt(ratio, 2) : 'N/A'} × the ${n}-candle ATR. ${wRank !== null && wRank <= 20 ? 'Bands are near their narrowest of the recent window. ' : wRank !== null && wRank >= 80 ? 'Bands are near their widest of the recent window. ' : ''}A description of past candles, not a forecast.`,
      limitations: g.warnings,
      chart: { kind: 'line', digits: 3, xLabels: b.slice(from).map(x => new Date(x.t * 1000).toISOString().replace('T', ' ').slice(5, 16)), series: [{ label: 'ATR % of price', color: '#e0b45c', points: atrN.slice(from).map((x, k) => (x === null ? null : (100 * x) / (b[from + k] as Candle).c)), pane: 0 }, { label: 'BB width %', color: '#5fc9e0', points: width.slice(from), pane: 1 }] },
      sources: [g.source]
    });
  }
};

export const volCompare: CalcDef = {
  id: 'vol-compare', name: 'Multi-timeframe volatility', category: 'volatility', version: 'vol-compare@1',
  summary: 'ATR, ATR % and expansion on 1D, 4H, 2H, 1H, 15M, 5M and 1M side by side (2H built from closed 1H).',
  keywords: ['volatility', 'multi timeframe', 'compare', 'atr', 'mtf'],
  fields: [INSTRUMENT_FIELD('XAU/USD'), { key: 'n', label: 'ATR period', kind: 'number', def: '14' }],
  needs: v => (v.sym ? MS_TFS.map(tf => ({ symbol: v.sym as string, tf })) : []),
  compute(v, ctx) {
    const r = new Reader(v);
    const sym = r.raw('sym');
    const inst = ctx.instrument(sym);
    if (!inst) r.error('Choose an instrument.'); else if (!inst.candles) r.error(`${sym} has no candle history in this app.`);
    else r.row({ label: 'Instrument', value: inst.symbol });
    const n = r.int('n', 'ATR period', 2, 100);
    if (!r.ok || !inst || n === null) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const rows: { tf: MsTf; atr: number | null; pctv: number | null; ratio: number | null; status: string; n: number }[] = [];
    const sources: DataSource[] = [];
    for (const tf of MS_TFS) {
      const s = ctx.series(sym, tf);
      if (s.status === 'LOADING' || s.status === 'UNAVAILABLE' || s.status === 'INVALID' || s.closed.length < 2 * n + 2) {
        rows.push({ tf, atr: null, pctv: null, ratio: null, status: s.status === 'LOADING' ? 'LOADING' : s.status === 'OK' || s.status === 'STALE' ? `INSUFFICIENT (${s.closed.length})` : s.status, n: s.closed.length });
        continue;
      }
      sources.push(seriesSource(sym, s, ctx.now));
      const a = cd.atr(s.closed, n), f = cd.atr(s.closed, 5);
      const i = s.closed.length - 1, last = s.closed[i] as Candle;
      const av = a[i] ?? null, fv = f[i] ?? null;
      rows.push({ tf, atr: av, pctv: av !== null ? (100 * av) / last.c : null, ratio: av && fv !== null ? fv / av : null, status: s.status === 'STALE' ? 'STALE' : 'OK', n: s.closed.length });
    }
    if (rows.every(x => x.status === 'LOADING')) return pending(r, [], 'Loading closed candles for seven timeframes…');
    const ok = rows.filter(x => x.pctv !== null);
    const hi = ok.length ? ok.reduce((a, b) => ((b.ratio ?? 0) > (a.ratio ?? 0) ? b : a)) : null;
    const dp = inst.digits;
    return done(r, {
      instrument: sym,
      formula: [`ATR(${n}) per timeframe; ATR% = ATR ÷ last close × 100`, 'Expansion ratio = ATR(5) ÷ ATR(n)'],
      steps: rows.map(x => `${MS_TF[x.tf].label}: ${x.atr !== null ? `ATR ${fmt(x.atr, dp + 1)}, ${fmt(x.pctv, 3)}%` : x.status}`),
      results: [
        { label: 'Timeframes measured', value: `${ok.length} / ${rows.length}`, tone: ok.length === rows.length ? 'gold' : 'warn' },
        { label: 'Most expanded', value: hi && hi.ratio !== null ? `${MS_TF[hi.tf].label} (${fmt(hi.ratio, 2)}×)` : 'N/A' }
      ] as Row[],
      table: { head: ['Timeframe', 'Candles', `ATR ${n}`, 'ATR %', 'Expansion', 'Regime', 'Data'], rows: rows.map(x => [MS_TF[x.tf].label, String(x.n), fmt(x.atr, dp), x.pctv !== null ? fmt(x.pctv, 3) + '%' : 'N/A', x.ratio !== null ? fmt(x.ratio, 2) + '×' : 'N/A', regimeOf(x.ratio).word, x.status]) },
      chart: { kind: 'bars', unit: '%', digits: 3, bars: rows.map(x => ({ label: MS_TF[x.tf].label, value: x.pctv, tone: regimeOf(x.ratio).tone })) },
      interpretation: 'Higher timeframes have larger ranges by construction; ATR % lets you compare the scale, the expansion ratio compares each timeframe with its own recent past.',
      missing: rows.filter(x => x.pctv === null).map(x => `${MS_TF[x.tf].label}: ${x.status}`),
      limitations: ['2H is built from closed 1H candles (UTC-aligned buckets).'],
      sources
    });
  }
};

export const dailyRange: CalcDef = {
  id: 'daily-range', name: 'Daily & weekly range', category: 'volatility', version: 'daily-range@1',
  summary: 'Average daily range, the last closed day versus that average, and the average weekly range built from closed D1 candles.',
  keywords: ['adr', 'daily range', 'weekly range', 'average range'],
  fields: [INSTRUMENT_FIELD('XAU/USD'), { key: 'n', label: 'Days', kind: 'number', def: '20' }, { key: 'w', label: 'Weeks', kind: 'number', def: '8' }],
  needs: v => (v.sym ? [{ symbol: v.sym, tf: 'D1' as const }] : []),
  compute(v, ctx) {
    const r = new Reader(v);
    const n = r.int('n', 'Days', 2, 200), w = r.int('w', 'Weeks', 1, 52);
    if (n === null || w === null) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const g = getSeries(r, ctx, r.raw('sym'), 'D1', n + 1);
    if (g.kind === 'pending') return pending(r, [], g.why, [g.source]);
    if (!r.ok || g.kind !== 'ok') return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const b = g.candles, inst = ctx.instrument(r.raw('sym'))!, dp = inst.digits;
    const ranges = b.map(x => x.h - x.l);
    const lastN = ranges.slice(-n);
    const adr = lastN.reduce((a, x) => a + x, 0) / n;
    const last = b[b.length - 1] as Candle;
    /* complete UTC weeks (Mon–Sun) before the current week */
    const nowSec = Math.floor(ctx.now / 1000);
    const weekOf = (t: number) => { const d = Math.floor(t / 86400); return (d - ((d + 3) % 7)) * 86400; };
    const cur = weekOf(nowSec);
    const weeks = new Map<number, { h: number; l: number; k: number }>();
    for (const x of b) { const k = weekOf(x.t); if (k >= cur) continue; const e = weeks.get(k); weeks.set(k, e ? { h: Math.max(e.h, x.h), l: Math.min(e.l, x.l), k: e.k + 1 } : { h: x.h, l: x.l, k: 1 }); }
    const wk = [...weeks.entries()].sort((a, c) => a[0] - c[0]).slice(-w);
    const awr = wk.length === w ? wk.reduce((a, [, e]) => a + (e.h - e.l), 0) / w : null;
    return done(r, {
      instrument: inst.symbol, tf: 'D1',
      formula: ['ADR = Σ (H − L) of the last n closed days ÷ n', 'Weekly range = highest high − lowest low of the closed D1 candles of a UTC week; AWR = mean of the last w complete weeks'],
      steps: [`${n} daily ranges: Σ = ${fmt(adr * n, dp)}`, `ADR = ${fmt(adr, dp + 1)}`, `Last closed day ${new Date(last.t * 1000).toISOString().slice(0, 10)}: ${fmt(last.h - last.l, dp)}`],
      results: [
        { label: `Average daily range (${n})`, value: fmt(adr, dp), tone: 'gold', unit: `${fmt((100 * adr) / last.c, 3)}% of price` },
        { label: 'Last closed day', value: fmt(last.h - last.l, dp), unit: `${fmt((last.h - last.l) / adr, 2)} × ADR` },
        { label: `Average weekly range (${w})`, value: awr !== null ? fmt(awr, dp) : 'INSUFFICIENT', note: awr === null ? `${wk.length} complete weeks available` : undefined }
      ],
      chart: { kind: 'bars', unit: '', digits: dp, bars: b.slice(-Math.min(30, b.length)).map(x => ({ label: new Date(x.t * 1000).toISOString().slice(5, 10), value: x.h - x.l, tone: (x.h - x.l) > adr ? 'warn' as const : 'muted' as const })) },
      interpretation: `The last closed day ranged ${fmt((last.h - last.l) / adr, 2)} × the ${n}-day average.`,
      limitations: g.warnings, sources: [g.source]
    });
  }
};

export const VOL_CALCS: readonly CalcDef[] = [volProfile, volCompare, dailyRange];
