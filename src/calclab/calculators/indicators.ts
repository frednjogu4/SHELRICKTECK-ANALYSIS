/*
 * Indicator Lab — one calculator per indicator, computed from CLOSED candles
 * of the app's history path with the shared Chart Desk engine (the values the
 * charts show) plus src/calclab/indicators.ts for the ones Chart Desk lacks.
 * A value is never computed with fewer candles than the indicator needs, and
 * VWMA is computed only when every candle carries provider volume.
 */
import * as cd from '../../chartdesk/indicators.ts';
import { hasVolume } from '../../chartdesk/indicators.ts';
import { MS_TF, type MsTf } from '../../marketstate/types.ts';
import type { Candle } from '../../strategy/types.ts';
import { fmt } from '../decimal.ts';
import { Reader, done, pending } from '../core.ts';
import { historicalVol, periodsPerYear, stdev, vwma, williamsR, wma, type Line } from '../indicators.ts';
import { INSTRUMENT_FIELD } from '../market.ts';
import { TF_FIELD, getSeries, isTf, needsSymTf } from '../series.ts';
import type { CalcDef, CalcCtx, ChartSpec, Row, Values } from '../types.ts';

interface P { readonly key: string; readonly label: string; readonly def: number; readonly min: number; readonly max: number; readonly float?: boolean }
interface Out { readonly label: string; readonly line: Line; readonly color: string; readonly pane: 0 | 1 }
interface IndSpec {
  readonly id: string; readonly name: string; readonly keywords: readonly string[]; readonly params: readonly P[];
  /** Closed candles needed for the newest value AND the previous one. */
  readonly min: (p: Record<string, number>) => number;
  readonly calc: (b: readonly Candle[], p: Record<string, number>, ctx: { tf: MsTf; allWeek: boolean }) => readonly Out[];
  /** Price-scaled (instrument digits) or a fixed number of decimals. */
  readonly scale: 'price' | number;
  readonly unit?: string;
  readonly formula: readonly string[];
  readonly hlines?: readonly number[];
  readonly volume?: boolean;
  readonly explain: (v: number, prev: number | null, close: number, p: Record<string, number>, outs: readonly Out[]) => string;
}

const GOLD = '#e0b45c', BLUE = '#7fa7ff', CYAN = '#5fc9e0', VIOLET = '#b58cff', RED = '#f0616d', GREEN = '#2ecc8f', GREY = '#8b95a7';
const per = (def: number, label = 'Period', min = 1, max = 500): P => ({ key: 'n', label, def, min, max });
const closes = (b: readonly Candle[]) => b.map(x => x.c);
const sideOfClose = (v: number, close: number) => (close > v ? 'above' : close < v ? 'below' : 'at');
const slope = (v: number, prev: number | null) => (prev === null ? '' : v > prev ? ' and rising versus the previous candle' : v < prev ? ' and falling versus the previous candle' : ' and unchanged');

const SPECS: readonly IndSpec[] = [
  { id: 'sma', name: 'SMA — simple moving average', keywords: ['sma', 'moving average', 'ma'], params: [per(20)], min: p => p.n! + 1, scale: 'price',
    calc: (b, p) => [{ label: `SMA ${p.n}`, line: cd.sma(closes(b), p.n!), color: BLUE, pane: 0 }], formula: ['SMA = (C₁ + … + Cₙ) ÷ n'],
    explain: (v, prev, c) => `The close is ${sideOfClose(v, c)} the average${slope(v, prev)}.` },
  { id: 'ema', name: 'EMA — exponential moving average', keywords: ['ema', 'exponential', 'moving average'], params: [per(20)], min: p => p.n! + 1, scale: 'price',
    calc: (b, p) => [{ label: `EMA ${p.n}`, line: cd.ema(closes(b), p.n!), color: GOLD, pane: 0 }], formula: ['k = 2 ÷ (n + 1)', 'EMAₜ = Cₜ × k + EMAₜ₋₁ × (1 − k); seeded with the SMA of the first n closes'],
    explain: (v, prev, c) => `The close is ${sideOfClose(v, c)} the EMA${slope(v, prev)}. Seeded with an SMA: values settle after roughly 3 × n candles.` },
  { id: 'wma', name: 'WMA — weighted moving average', keywords: ['wma', 'weighted', 'linear'], params: [per(20)], min: p => p.n! + 1, scale: 'price',
    calc: (b, p) => [{ label: `WMA ${p.n}`, line: wma(closes(b), p.n!), color: CYAN, pane: 0 }], formula: ['WMA = Σ (weightᵢ × Cᵢ) ÷ Σ weightᵢ, weights n … 1 (newest = n)'],
    explain: (v, prev, c) => `The close is ${sideOfClose(v, c)} the WMA${slope(v, prev)}.` },
  { id: 'vwma', name: 'VWMA — volume-weighted moving average', keywords: ['vwma', 'volume', 'weighted'], params: [per(20)], min: p => p.n! + 1, scale: 'price', volume: true,
    calc: (b, p) => [{ label: `VWMA ${p.n}`, line: vwma(b, p.n!), color: VIOLET, pane: 0 }], formula: ['VWMA = Σ (Cᵢ × Vᵢ) ÷ Σ Vᵢ over n candles'],
    explain: (v, prev, c) => `The close is ${sideOfClose(v, c)} the VWMA${slope(v, prev)}.` },
  { id: 'rsi', name: 'RSI — relative strength index', keywords: ['rsi', 'relative strength', 'momentum', 'oscillator'], params: [per(14, 'Period', 2, 100)], min: p => p.n! + 2, scale: 2, hlines: [30, 50, 70],
    calc: (b, p) => [{ label: `RSI ${p.n}`, line: cd.rsi(closes(b), p.n!), color: VIOLET, pane: 1 }], formula: ['Gains / losses smoothed with Wilder’s average (RMA) over n', 'RS = avg gain ÷ avg loss; RSI = 100 − 100 ÷ (1 + RS)'],
    explain: v => `RSI ${fmt(v, 1)} is ${v >= 70 ? 'at or above 70' : v <= 30 ? 'at or below 30' : 'between 30 and 70'} — a measure of recent gains versus losses, not a turning-point signal.` },
  { id: 'macd', name: 'MACD', keywords: ['macd', 'convergence', 'divergence', 'signal'], params: [{ key: 'f', label: 'Fast', def: 12, min: 2, max: 100 }, { key: 's', label: 'Slow', def: 26, min: 3, max: 200 }, { key: 'g', label: 'Signal', def: 9, min: 2, max: 100 }], min: p => p.s! + p.g! , scale: 'price',
    calc: (b, p) => { const m = cd.macd(closes(b), p.f!, p.s!, p.g!); return [{ label: 'MACD', line: m.line, color: CYAN, pane: 1 }, { label: 'Signal', line: m.signal, color: GOLD, pane: 1 }, { label: 'Histogram', line: m.hist, color: GREY, pane: 1 }]; },
    formula: ['MACD = EMA(fast) − EMA(slow)', 'Signal = EMA(MACD, signal)', 'Histogram = MACD − Signal'], hlines: [0],
    explain: (v, _p, _c, _q, o) => { const s = o[1]!.line[o[1]!.line.length - 1]; return `MACD is ${v >= 0 ? 'above' : 'below'} zero and ${s !== null && s !== undefined ? (v >= s ? 'above' : 'below') : 'N/A versus'} its signal line.`; } },
  { id: 'stoch', name: 'Stochastic oscillator', keywords: ['stochastic', 'stoch', '%k', '%d'], params: [{ key: 'k', label: '%K period', def: 14, min: 2, max: 100 }, { key: 'sm', label: '%K smoothing', def: 3, min: 1, max: 20 }, { key: 'd', label: '%D period', def: 3, min: 1, max: 20 }], min: p => p.k! + p.sm! + p.d! - 1, scale: 2, hlines: [20, 80],
    calc: (b, p) => { const s = cd.stochastic(b, p.k!, p.sm!, p.d!); return [{ label: '%K', line: s.k, color: GOLD, pane: 1 }, { label: '%D', line: s.d, color: BLUE, pane: 1 }]; },
    formula: ['Raw %K = 100 × (C − lowest low) ÷ (highest high − lowest low) over the %K period', '%K = SMA(raw, smoothing); %D = SMA(%K, %D period)'],
    explain: v => `%K ${fmt(v, 1)}: the close sits ${fmt(v, 0)}% of the way up the recent high-low range.` },
  { id: 'roc', name: 'ROC — rate of change', keywords: ['roc', 'rate of change', 'momentum'], params: [per(12, 'Period', 1, 200)], min: p => p.n! + 2, scale: 3, unit: '%', hlines: [0],
    calc: (b, p) => [{ label: `ROC ${p.n}`, line: cd.roc(closes(b), p.n!), color: CYAN, pane: 1 }], formula: ['ROC = 100 × (Cₜ − Cₜ₋ₙ) ÷ Cₜ₋ₙ'],
    explain: (v, _p, _c, p) => `The close is ${fmt(Math.abs(v), 3)}% ${v >= 0 ? 'above' : 'below'} the close ${p.n} candles earlier.` },
  { id: 'momentum', name: 'Momentum', keywords: ['momentum', 'mom'], params: [per(10, 'Period', 1, 200)], min: p => p.n! + 2, scale: 'price', hlines: [0],
    calc: (b, p) => [{ label: `MOM ${p.n}`, line: cd.momentum(closes(b), p.n!), color: BLUE, pane: 1 }], formula: ['Momentum = Cₜ − Cₜ₋ₙ'],
    explain: (v, _p, _c, p) => `The close is ${v >= 0 ? 'higher' : 'lower'} than ${p.n} candles earlier.` },
  { id: 'atr', name: 'ATR — average true range', keywords: ['atr', 'true range', 'volatility'], params: [per(14, 'Period', 1, 200)], min: p => p.n! + 1, scale: 'price',
    calc: (b, p) => [{ label: `ATR ${p.n}`, line: cd.atr(b, p.n!), color: GOLD, pane: 1 }], formula: ['TR = max(H − L, |H − Cₚᵣₑᵥ|, |L − Cₚᵣₑᵥ|)', 'ATR = Wilder average (RMA) of TR over n'],
    explain: (v, prev) => `Average candle range including gaps${slope(v, prev)}.` },
  { id: 'atrpct', name: 'ATR % of price', keywords: ['atr%', 'atr percent', 'normalised volatility'], params: [per(14, 'Period', 1, 200)], min: p => p.n! + 1, scale: 3, unit: '%',
    calc: (b, p) => { const a = cd.atr(b, p.n!); return [{ label: `ATR% ${p.n}`, line: a.map((x, i) => (x === null ? null : (100 * x) / (b[i] as Candle).c)), color: GOLD, pane: 1 }]; }, formula: ['ATR% = ATR ÷ Close × 100'],
    explain: v => `A typical candle spans about ${fmt(v, 2)}% of price — comparable across instruments.` },
  { id: 'bb', name: 'Bollinger Bands', keywords: ['bollinger', 'bands', 'bb', 'width'], params: [per(20, 'Period', 2, 200), { key: 'k', label: 'Std. deviations', def: 2, min: 0.5, max: 5, float: true }], min: p => p.n! + 1, scale: 'price',
    calc: (b, p) => { const x = cd.bollinger(closes(b), p.n!, p.k!); return [{ label: 'Middle (SMA)', line: x.mid, color: GREY, pane: 0 }, { label: 'Upper', line: x.upper, color: GOLD, pane: 0 }, { label: 'Lower', line: x.lower, color: GOLD, pane: 0 }]; },
    formula: ['Middle = SMA(C, n)', 'Upper / Lower = Middle ± k × population standard deviation of C over n', 'Width % = (Upper − Lower) ÷ Middle × 100'],
    explain: (v, _p, c, _q, o) => { const u = o[1]!.line.at(-1) as number, l = o[2]!.line.at(-1) as number; return `Close ${c > u ? 'above the upper band' : c < l ? 'below the lower band' : 'inside the bands'}; band width ${fmt((100 * (u - l)) / v, 2)}% of the middle.`; } },
  { id: 'stdev', name: 'Standard deviation of closes', keywords: ['standard deviation', 'stdev', 'sigma', 'dispersion'], params: [per(20, 'Period', 2, 500)], min: p => p.n! + 1, scale: 'price',
    calc: (b, p) => [{ label: `StdDev ${p.n}`, line: stdev(closes(b), p.n!), color: CYAN, pane: 1 }], formula: ['σ = √( Σ (Cᵢ − mean)² ÷ n ) — population, as in Bollinger Bands'],
    explain: (v, prev) => `Closes are dispersed about ${fmt(v, 5)} around their mean${slope(v, prev)}.` },
  { id: 'hv', name: 'Historical volatility (annualised)', keywords: ['historical volatility', 'hv', 'realised', 'annualised'], params: [per(20, 'Returns', 2, 500)], min: p => p.n! + 2, scale: 2, unit: '%',
    calc: (b, p, c) => [{ label: `HV ${p.n}`, line: historicalVol(closes(b), p.n!, periodsPerYear(MS_TF[c.tf].sec, c.allWeek)), color: RED, pane: 1 }],
    formula: ['rᵢ = ln(Cᵢ ÷ Cᵢ₋₁)', 'HV = sample σ(r over n) × √(periods per year) × 100', 'Periods per year = (365 for 24/7 markets, else 252) × candles per day'],
    explain: v => `Close-to-close volatility of about ${fmt(v, 1)}% a year if the recent variability persisted — a description of the past, not a forecast.` },
  { id: 'adx', name: 'ADX / DMI', keywords: ['adx', 'dmi', '+di', '-di', 'directional', 'trend strength'], params: [per(14, 'Period', 2, 100)], min: p => 2 * p.n! + 1, scale: 2, hlines: [20, 25],
    calc: (b, p) => { const x = cd.adx(b, p.n!); return [{ label: 'ADX', line: x.adx, color: '#f4f6fa', pane: 1 }, { label: '+DI', line: x.plus, color: GREEN, pane: 1 }, { label: '−DI', line: x.minus, color: RED, pane: 1 }]; },
    formula: ['+DM / −DM from consecutive highs / lows; TR as for ATR', '+DI = 100 × RMA(+DM) ÷ RMA(TR); −DI likewise', 'ADX = RMA of DX = 100 × |+DI − −DI| ÷ (+DI + −DI)'],
    explain: (v, _p, _c, _q, o) => { const pl = o[1]!.line.at(-1) as number, mi = o[2]!.line.at(-1) as number; return `ADX ${fmt(v, 1)} measures trend strength regardless of direction; +DI ${fmt(pl, 1)} is ${pl >= mi ? 'above' : 'below'} −DI ${fmt(mi, 1)}.`; } },
  { id: 'ma-align', name: 'Moving-average alignment', keywords: ['alignment', 'ema stack', 'ma ribbon', 'trend'], params: [{ key: 'a', label: 'Fast EMA', def: 20, min: 2, max: 400 }, { key: 'b', label: 'Medium EMA', def: 50, min: 3, max: 400 }, { key: 'c', label: 'Slow EMA', def: 200, min: 4, max: 500 }], min: p => Math.max(p.a!, p.b!, p.c!) + 1, scale: 'price',
    calc: (b, p) => [{ label: `EMA ${p.a}`, line: cd.ema(closes(b), p.a!), color: GOLD, pane: 0 }, { label: `EMA ${p.b}`, line: cd.ema(closes(b), p.b!), color: CYAN, pane: 0 }, { label: `EMA ${p.c}`, line: cd.ema(closes(b), p.c!), color: RED, pane: 0 }],
    formula: ['Bullish order: Close > fast > medium > slow', 'Bearish order: Close < fast < medium < slow', 'Otherwise: mixed'],
    explain: (_v, _p, c, _q, o) => { const [f, m, s] = o.map(x => x.line.at(-1) as number); return c > f! && f! > m! && m! > s! ? 'Fully bullish order (close > fast > medium > slow).' : c < f! && f! < m! && m! < s! ? 'Fully bearish order (close < fast < medium < slow).' : 'Mixed order — the averages are not stacked.'; } },
  { id: 'psar', name: 'Parabolic SAR', keywords: ['parabolic', 'sar', 'stop and reverse'], params: [{ key: 'st', label: 'Step', def: 0.02, min: 0.005, max: 0.1, float: true }, { key: 'mx', label: 'Maximum', def: 0.2, min: 0.05, max: 0.5, float: true }], min: () => 20, scale: 'price',
    calc: (b, p) => [{ label: 'SAR', line: cd.parabolicSar(b, p.st!, p.mx!), color: '#f4f6fa', pane: 0 }], formula: ['SARₜ₊₁ = SARₜ + AF × (EP − SARₜ)', 'AF starts at step, rises by step at each new extreme up to the maximum; reverses when price crosses SAR'],
    explain: (v, _p, c) => `SAR is ${v < c ? 'below' : 'above'} the close (the ${v < c ? 'rising' : 'falling'} phase of the system).` },
  { id: 'cci', name: 'CCI — commodity channel index', keywords: ['cci', 'commodity channel'], params: [per(20, 'Period', 2, 200)], min: p => p.n! + 1, scale: 2, hlines: [-100, 0, 100],
    calc: (b, p) => [{ label: `CCI ${p.n}`, line: cd.cci(b, p.n!), color: '#ff9f5a', pane: 1 }], formula: ['TP = (H + L + C) ÷ 3', 'CCI = (TP − SMA(TP)) ÷ (0.015 × mean absolute deviation)'],
    explain: v => `CCI ${fmt(v, 0)}: typical price is ${Math.abs(v) >= 100 ? 'more than' : 'within'} 100 units of its average deviation from the mean.` },
  { id: 'williams', name: 'Williams %R', keywords: ['williams', '%r', 'oscillator'], params: [per(14, 'Period', 2, 200)], min: p => p.n! + 1, scale: 2, hlines: [-80, -20],
    calc: (b, p) => [{ label: `%R ${p.n}`, line: williamsR(b, p.n!), color: CYAN, pane: 1 }], formula: ['%R = −100 × (Highest high − Close) ÷ (Highest high − Lowest low) over n'],
    explain: v => `%R ${fmt(v, 1)}: the close is ${fmt(-v, 0)}% below the top of the recent range.` }
];

const lastIdx = (l: Line) => { for (let i = l.length - 1; i >= 0; i--) if (l[i] !== null) return i; return -1; };

function indicatorCalc(s: IndSpec): CalcDef {
  return {
    id: 'ind-' + s.id, name: s.name, category: 'indicators', version: `ind-${s.id}@1`,
    summary: `${s.name} from closed candles — value, previous value, formula and chart (Chart Desk engine).`,
    keywords: [...s.keywords, 'indicator'],
    fields: [INSTRUMENT_FIELD('XAU/USD'), TF_FIELD('H1'), ...s.params.map(p => ({ key: p.key, label: p.label, kind: 'number' as const, def: String(p.def) }))],
    needs: v => needsSymTf(v),
    compute(v: Values, ctx: CalcCtx) {
      const r = new Reader(v);
      const sym = r.raw('sym'), tfRaw = r.raw('tf');
      if (!isTf(tfRaw)) r.error('Choose a timeframe.');
      const p: Record<string, number> = {};
      for (const d of s.params) {
        const x = r.num(d.key, d.label, { min: d.min, max: d.max, int: !d.float });
        if (x) p[d.key] = x.toNumber();
      }
      if (s.id === 'macd' && p.f !== undefined && p.s !== undefined && p.f >= p.s) r.error('The fast period must be shorter than the slow period.');
      if (s.id === 'ma-align' && p.a !== undefined && p.b !== undefined && p.c !== undefined && !(p.a < p.b && p.b < p.c)) r.error('Periods must increase: fast < medium < slow.');
      if (!r.ok || !isTf(tfRaw)) return done(r, { formula: s.formula, steps: [], results: [], interpretation: '' });
      const tf = tfRaw as MsTf;
      const min = s.min(p);
      const g = getSeries(r, ctx, sym, tf, min);
      if (g.kind === 'pending') return pending(r, s.formula, g.why, [g.source]);
      if (g.kind === 'error') return done(r, { formula: s.formula, steps: [], results: [], interpretation: '' });
      const b = g.candles;
      if (s.volume && !hasVolume(b)) {
        r.error(`VWMA needs provider volume on every candle; ${g.series.source ?? 'this feed'} sends none for ${sym}. It is not computed from a substitute.`);
        return done(r, { formula: s.formula, steps: [], results: [], interpretation: '' });
      }
      const inst = ctx.instrument(sym)!;
      const outs = s.calc(b, p, { tf, allWeek: inst.category === 'crypto' || inst.category === 'synthetics' });
      const main = outs[0]!.line;
      const i = lastIdx(main);
      if (i !== b.length - 1) { r.error(`Insufficient history: the indicator has no value on the newest closed candle with ${b.length} candles.`); return done(r, { formula: s.formula, steps: [], results: [], interpretation: '' }); }
      const val = main[i] as number, prev = main[i - 1] ?? null;
      const dp = s.scale === 'price' ? inst.digits + (s.id === 'stdev' || s.id === 'momentum' || s.id === 'macd' ? 1 : 0) : s.scale;
      const last = b[b.length - 1] as Candle;
      const show = 140;
      const from = Math.max(0, b.length - show);
      const hasOverlay = outs.some(o => o.pane === 0);
      const chart: ChartSpec = {
        kind: 'line', digits: dp,
        xLabels: b.slice(from).map(x => new Date(x.t * 1000).toISOString().replace('T', ' ').slice(5, 16)),
        series: [...(hasOverlay || outs.some(o => o.pane === 1) ? [{ label: 'Close', color: '#c9d1e0', points: b.slice(from).map(x => x.c), pane: 0 }] : []), ...outs.map(o => ({ label: o.label, color: o.color, points: o.line.slice(from), pane: o.pane }))],
        hlines: (s.hlines ?? []).map(y => ({ y, label: String(y), pane: 1 }))
      };
      const extra: Row[] = outs.slice(1).map(o => ({ label: o.label, value: fmt(o.line[i] ?? null, dp), unit: s.unit }));
      return done(r, {
        instrument: sym, tf,
        formula: [...s.formula, `Computed in IEEE double precision with the shared Chart Desk engine; displayed to ${dp} decimals.`],
        steps: [`${b.length} closed ${MS_TF[tf].label} candles (minimum ${min} for these settings)`, `Newest closed candle ${new Date(last.t * 1000).toISOString().replace('T', ' ').slice(0, 16)} UTC, close ${last.c}`, `Value on that candle = ${fmt(val, dp + 2)}${prev !== null ? `; previous = ${fmt(prev, dp + 2)}` : ''}`],
        results: [
          { label: outs[0]!.label, value: fmt(val, dp), unit: s.unit, tone: 'gold' },
          { label: 'Previous value', value: fmt(prev, dp), unit: s.unit },
          { label: 'Change', value: prev !== null ? fmt(val - prev, dp, { sign: true }) : 'N/A' },
          ...extra,
          { label: 'Input candles', value: String(b.length), unit: `closed ${MS_TF[tf].label}` }
        ],
        interpretation: s.explain(val, prev, last.c, p, outs) + ' Measurement only — not a signal.',
        limitations: [...g.warnings, ...(s.id === 'ema' || s.id === 'macd' || s.id === 'ma-align' ? ['EMA values depend on how much history precedes them; Chart Desk seeds with an SMA, so platforms with different history can differ slightly.'] : [])],
        assumptions: ['Closed candles only — the forming candle is never used.'],
        chart, sources: [g.source]
      });
    }
  };
}

export const INDICATOR_SPECS = SPECS;
export const INDICATOR_CALCS: readonly CalcDef[] = SPECS.map(indicatorCalc);
