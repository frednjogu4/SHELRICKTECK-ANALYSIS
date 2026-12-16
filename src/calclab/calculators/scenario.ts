/*
 * Historical scenario testing on CLOSED candles of the app's history path.
 * Hypothetical rules are evaluated on a candle's close and filled at the NEXT
 * candle's open (no look-ahead); stops and targets are checked on later
 * candles' high / low, the stop first when both are touched in one candle.
 * Results describe the past sample only — never a promise of future results.
 */
import * as cd from '../../chartdesk/indicators.ts';
import { MS_TF, type MsTf } from '../../marketstate/types.ts';
import type { Candle } from '../../strategy/types.ts';
import { Dec, fmt } from '../decimal.ts';
import { Reader, done, pending, toneOf } from '../core.ts';
import { perfStats } from '../portfolio.ts';
import { INSTRUMENT_FIELD } from '../market.ts';
import { TF_FIELD, getSeries, isTf, needsSymTf } from '../series.ts';
import type { CalcDef, Row } from '../types.ts';

export type Rule = 'ema-cross' | 'rsi-revert' | 'breakout';
export interface ScenarioCfg { rule: Rule; side: 'long' | 'short' | 'both'; fast: number; slow: number; rsiN: number; rsiLo: number; rsiHi: number; brk: number; atrN: number; slAtr: number; tpAtr: number; maxBars: number; costPx: number }
export interface SimTrade { readonly dir: 1 | -1; readonly i0: number; readonly i1: number; readonly entry: number; readonly exit: number; readonly risk: number; readonly r: number; readonly retPct: number; readonly why: string }

/** Signal on candle i (evaluated at its close): +1 long, −1 short, 0 none. */
function signals(b: readonly Candle[], c: ScenarioCfg): Int8Array {
  const n = b.length, out = new Int8Array(n), cl = b.map(x => x.c);
  if (c.rule === 'ema-cross') {
    const f = cd.ema(cl, c.fast), s = cd.ema(cl, c.slow);
    for (let i = 1; i < n; i++) { const a = f[i], p = s[i], a0 = f[i - 1], p0 = s[i - 1]; if (a == null || p == null || a0 == null || p0 == null) continue; if (a0 <= p0 && a > p) out[i] = 1; else if (a0 >= p0 && a < p) out[i] = -1; }
  } else if (c.rule === 'rsi-revert') {
    const r = cd.rsi(cl, c.rsiN);
    for (let i = 1; i < n; i++) { const a = r[i], a0 = r[i - 1]; if (a == null || a0 == null) continue; if (a0 < c.rsiLo && a >= c.rsiLo) out[i] = 1; else if (a0 > c.rsiHi && a <= c.rsiHi) out[i] = -1; }
  } else {
    for (let i = c.brk; i < n; i++) {
      let h = -Infinity, l = Infinity;
      for (let j = i - c.brk; j < i; j++) { h = Math.max(h, (b[j] as Candle).h); l = Math.min(l, (b[j] as Candle).l); }
      if ((b[i] as Candle).c > h) out[i] = 1; else if ((b[i] as Candle).c < l) out[i] = -1;
    }
  }
  return out;
}

export function runScenario(b: readonly Candle[], c: ScenarioCfg): SimTrade[] {
  const sig = signals(b, c), atr = cd.atr(b, c.atrN);
  const trades: SimTrade[] = [];
  let i = 0;
  while (i < b.length - 1) {
    const s = sig[i] as number;
    const a = atr[i];
    if (!s || a == null || a <= 0 || (c.side === 'long' && s < 0) || (c.side === 'short' && s > 0)) { i++; continue; }
    const dir = s as 1 | -1;
    const i0 = i + 1;
    const entry = (b[i0] as Candle).o + dir * c.costPx / 2;
    const risk = c.slAtr * a;
    const sl = entry - dir * risk, tp = entry + dir * c.tpAtr * a;
    let exit: number | null = null, i1 = i0, why = '';
    for (let k = i0; k < b.length; k++) {
      const x = b[k] as Candle;
      const hitSl = dir > 0 ? x.l <= sl : x.h >= sl, hitTp = dir > 0 ? x.h >= tp : x.l <= tp;
      if (hitSl) { exit = sl; i1 = k; why = 'stop'; break; }
      if (hitTp) { exit = tp; i1 = k; why = 'target'; break; }
      if (k > i0 && (sig[k] as number) === -dir) { exit = x.c; i1 = k; why = 'opposite signal'; break; }
      if (k - i0 + 1 >= c.maxBars) { exit = x.c; i1 = k; why = 'time limit'; break; }
    }
    if (exit === null) break; /* still open at the end of the data: not counted */
    const fill = exit - dir * c.costPx / 2;
    const move = (fill - entry) * dir;
    trades.push({ dir, i0, i1, entry, exit: fill, risk, r: move / risk, retPct: (100 * move) / entry, why });
    i = i1 + 1;
  }
  return trades;
}

const parseDay = (s: string): number | null => { if (!s) return null; const t = Date.parse(s + (s.length <= 10 ? 'T00:00:00Z' : '')); return Number.isFinite(t) ? Math.floor(t / 1000) : NaN; };

export const scenarioTest: CalcDef = {
  id: 'scenario', name: 'Historical scenario test', category: 'scenario', version: 'scenario@1',
  summary: 'Evaluate a hypothetical entry / exit rule on past closed candles with spread, fees and slippage — trades, win rate, drawdown, profit factor and equity curve.',
  keywords: ['backtest', 'scenario', 'historical', 'simulation', 'strategy', 'rules', 'equity'],
  fields: [
    INSTRUMENT_FIELD('XAU/USD'), TF_FIELD('H1'),
    { key: 'from', label: 'From date (UTC, optional)', kind: 'text', def: '', placeholder: 'YYYY-MM-DD' },
    { key: 'to', label: 'To date (UTC, optional)', kind: 'text', def: '', placeholder: 'YYYY-MM-DD' },
    { key: 'rule', label: 'Hypothetical entry rule', kind: 'select', def: 'ema-cross', options: [{ value: 'ema-cross', label: 'EMA cross (fast over slow)' }, { value: 'rsi-revert', label: 'RSI re-entry from extremes' }, { value: 'breakout', label: 'Close beyond the N-candle range' }] },
    { key: 'side', label: 'Directions', kind: 'select', def: 'both', options: [{ value: 'both', label: 'Long and short' }, { value: 'long', label: 'Long only' }, { value: 'short', label: 'Short only' }] },
    { key: 'fast', label: 'Fast EMA', kind: 'number', def: '20', showIf: v => v.rule === 'ema-cross' },
    { key: 'slow', label: 'Slow EMA', kind: 'number', def: '50', showIf: v => v.rule === 'ema-cross' },
    { key: 'rsiN', label: 'RSI period', kind: 'number', def: '14', showIf: v => v.rule === 'rsi-revert' },
    { key: 'rsiLo', label: 'RSI lower', kind: 'number', def: '30', showIf: v => v.rule === 'rsi-revert' },
    { key: 'rsiHi', label: 'RSI upper', kind: 'number', def: '70', showIf: v => v.rule === 'rsi-revert' },
    { key: 'brk', label: 'Range length (candles)', kind: 'number', def: '20', showIf: v => v.rule === 'breakout' },
    { key: 'slAtr', label: 'Stop (× ATR 14)', kind: 'number', def: '1.5' },
    { key: 'tpAtr', label: 'Target (× ATR 14)', kind: 'number', def: '3' },
    { key: 'maxBars', label: 'Time limit (candles)', kind: 'number', def: '48', advanced: true },
    { key: 'spread', label: 'Spread (price)', kind: 'number', def: '0.30', advanced: true },
    { key: 'slip', label: 'Slippage per fill (price)', kind: 'number', def: '0.10', advanced: true },
    { key: 'fee', label: 'Fee per round trip (price equivalent)', kind: 'number', def: '0', advanced: true }
  ],
  needs: v => needsSymTf(v),
  compute(v, ctx) {
    const r = new Reader(v);
    const tf = r.raw('tf'); if (!isTf(tf)) r.error('Choose a timeframe.');
    const fromS = parseDay(r.raw('from')), toS = parseDay(r.raw('to'));
    if (Number.isNaN(fromS) || Number.isNaN(toS)) r.error('Dates must be YYYY-MM-DD.');
    if (fromS && toS && fromS >= toS) r.error('The “from” date must be before the “to” date.');
    if (fromS) r.row({ label: 'From', value: r.raw('from') }); if (toS) r.row({ label: 'To', value: r.raw('to') });
    const rule = r.pick('rule', 'Rule', ['ema-cross', 'rsi-revert', 'breakout'] as const);
    const side = r.pick('side', 'Directions', ['both', 'long', 'short'] as const);
    const fast = rule === 'ema-cross' ? r.int('fast', 'Fast EMA', 2, 200) : 20, slow = rule === 'ema-cross' ? r.int('slow', 'Slow EMA', 3, 400) : 50;
    const rsiN = rule === 'rsi-revert' ? r.int('rsiN', 'RSI period', 2, 100) : 14;
    const rsiLo = rule === 'rsi-revert' ? r.num('rsiLo', 'RSI lower', { gt: 0, max: 100 }) : new Dec(30), rsiHi = rule === 'rsi-revert' ? r.num('rsiHi', 'RSI upper', { gt: 0, max: 100 }) : new Dec(70);
    const brk = rule === 'breakout' ? r.int('brk', 'Range length', 2, 300) : 20;
    const slAtr = r.num('slAtr', 'Stop', { gt: 0, max: 20 }), tpAtr = r.num('tpAtr', 'Target', { gt: 0, max: 50 });
    const maxBars = r.int('maxBars', 'Time limit', 1, 2000);
    const spread = r.num('spread', 'Spread', { min: 0 }), slip = r.num('slip', 'Slippage', { min: 0 }), fee = r.num('fee', 'Fee', { min: 0 });
    if (fast !== null && slow !== null && fast >= slow) r.error('The fast EMA must be shorter than the slow EMA.');
    if (rsiLo && rsiHi && !rsiLo.lt(rsiHi)) r.error('RSI lower must be below RSI upper.');
    if (!r.ok || !isTf(tf) || fast === null || slow === null || rsiN === null || !rsiLo || !rsiHi || brk === null || !slAtr || !tpAtr || maxBars === null || !spread || !slip || !fee) return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const warm = Math.max(rule === 'ema-cross' ? slow : rule === 'rsi-revert' ? rsiN + 1 : brk, 15);
    const g = getSeries(r, ctx, r.raw('sym'), tf as MsTf, warm + 30);
    if (g.kind === 'pending') return pending(r, [], g.why, [g.source]);
    if (g.kind === 'error') return done(r, { formula: [], steps: [], results: [], interpretation: '' });
    const all = g.candles;
    const lo = fromS ? all.findIndex(x => x.t >= fromS) : 0;
    const hiIdx = toS ? all.findIndex(x => x.t >= toS) : -1;
    const b = all.slice(Math.max(0, (lo < 0 ? all.length : lo) - warm), hiIdx < 0 ? all.length : hiIdx);
    const first = all[0] as Candle;
    const warnings = [...g.warnings];
    if (fromS && fromS < first.t) warnings.push(`Requested from ${r.raw('from')}, but history starts ${new Date(first.t * 1000).toISOString().slice(0, 10)} (${all.length} candles available on this path).`);
    if (b.length < warm + 10) { r.error(`Only ${b.length} closed candles fall in the chosen dates (${warm + 10} needed).`); return done(r, { formula: [], steps: [], results: [], interpretation: '' }); }
    const costPx = spread.plus(slip.times(2)).plus(fee).toNumber();
    const cfg: ScenarioCfg = { rule, side, fast, slow, rsiN, rsiLo: rsiLo.toNumber(), rsiHi: rsiHi.toNumber(), brk, atrN: 14, slAtr: slAtr.toNumber(), tpAtr: tpAtr.toNumber(), maxBars, costPx };
    const trades = runScenario(b, cfg).filter(t => !fromS || (b[t.i0] as Candle).t >= fromS);
    const stats = perfStats(trades.map(t => ({ pnl: new Dec(t.retPct.toFixed(10)), r: t.r })), new Dec(100));
    /* compounded % equity (1× notional, no leverage) */
    let eq = 100; const curve = [100];
    for (const t of trades) { eq *= 1 + t.retPct / 100; curve.push(eq); }
    let peak = 100, mdd = 0; for (const x of curve) { peak = Math.max(peak, x); mdd = Math.max(mdd, (100 * (peak - x)) / peak); }
    const inst = ctx.instrument(r.raw('sym'))!;
    if (trades.length < 30) warnings.push(`Only ${trades.length} trades — far too few to describe the rule reliably.`);
    const ruleTxt = rule === 'ema-cross' ? `EMA ${fast} crosses EMA ${slow}` : rule === 'rsi-revert' ? `RSI ${rsiN} re-enters ${rsiLo}–${rsiHi}` : `close beyond the prior ${brk}-candle range`;
    const results: Row[] = [
      { label: 'Hypothetical return (compounded, 1×)', value: `${fmt(eq - 100, 2, { sign: true })}%`, tone: toneOf(eq - 100) },
      { label: 'Trades', value: String(trades.length), unit: `${stats.wins} W · ${stats.losses} L` },
      { label: 'Win rate', value: stats.winRate !== null ? fmt(stats.winRate, 1) + '%' : 'N/A' },
      { label: 'Profit factor', value: stats.profitFactor ? fmt(stats.profitFactor, 2) : 'N/A' },
      { label: 'Average R', value: stats.avgR !== null ? fmt(stats.avgR, 2) + 'R' : 'N/A' },
      { label: 'Max drawdown', value: `−${fmt(mdd, 2)}%`, tone: 'bear' },
      { label: 'Exits', value: ['target', 'stop', 'opposite signal', 'time limit'].map(w => `${w} ${trades.filter(t => t.why === w).length}`).join(' · ') }
    ];
    return done(r, {
      instrument: inst.symbol, tf,
      formula: ['Signal on a candle’s close → fill at the next candle’s open ± half the costs', `Stop = entry ∓ ${slAtr} × ATR(14), target = entry ± ${tpAtr} × ATR(14); stop assumed first if both are touched in one candle`, 'Costs per round trip = spread + 2 × slippage + fee (price units)', 'Trade return % = direction × (exit − entry) ÷ entry × 100; equity compounds at 1× notional'],
      steps: [`${b.length} closed ${MS_TF[tf].label} candles (${warm} warm-up) from ${new Date((b[0] as Candle).t * 1000).toISOString().slice(0, 10)} to ${new Date((b.at(-1) as Candle).t * 1000).toISOString().slice(0, 10)}`, `Rule: ${ruleTxt}; ${side}`, `Round-trip cost ${fmt(costPx, inst.digits + 1)} in price`],
      results,
      table: trades.length ? { head: ['Entry (UTC)', 'Dir', 'Entry', 'Exit', 'R', 'Return %', 'Exit reason'], rows: trades.slice(-25).reverse().map(t => [new Date((b[t.i0] as Candle).t * 1000).toISOString().replace('T', ' ').slice(0, 16), t.dir > 0 ? 'Long' : 'Short', fmt(t.entry, inst.digits), fmt(t.exit, inst.digits), fmt(t.r, 2), fmt(t.retPct, 3, { sign: true }), t.why]) } : undefined,
      chart: { kind: 'line', digits: 2, xLabels: ['start', ...trades.map(t => new Date((b[t.i1] as Candle).t * 1000).toISOString().slice(5, 10))], series: [{ label: 'Hypothetical equity (start 100)', color: '#e0b45c', points: curve }] },
      interpretation: `HISTORICAL SIMULATION: on this sample the rule produced ${trades.length} hypothetical trades and ${fmt(eq - 100, 2, { sign: true })}%. Past behaviour does not promise future results. For the Strategy Builder’s confluence rules use the Strategy Backtesting Lab.`,
      limitations: [...warnings, 'A position still open at the end of the data is not counted.', 'No swaps, gaps inside candles, partial fills or position sizing.'],
      assumptions: ['Closed candles only; signals never use the candle they are filled on.'],
      sources: [g.source]
    });
  }
};

export const SCENARIO_CALCS: readonly CalcDef[] = [scenarioTest];
