/*
 * MEGA PRO trend view for Chart Desk panes: EMA-crossover markers, confirmed
 * BUY/SELL arrows and entry / stop / TP levels, all from the shared pure core
 * (server/lib/trendcore.js, ma-crossover-trend-v1) over CLOSED candles only.
 *
 * No repainting: a crossover marker sits on the closed bar where the fast EMA
 * crossed the slow EMA; a BUY/SELL arrow sits on the first closed bar whose
 * prefix decision (structure, RSI, MACD, ADX, strength, swing/ATR plan)
 * confirmed the crossover — evaluated by replaying only the bars up to that
 * point, exactly as the live engine saw them. Levels show only while the
 * latest closed bar still carries a confirmed BUY/SELL plan.
 *
 * Scope: a pane holds one timeframe, so chart-local evaluation runs with
 * requireMtf:false and its labels say "on this timeframe". Higher-timeframe
 * confirmation is applied where the evidence exists — the Sniper Desk
 * decision and the durable signal worker — never invented here.
 *
 * Display only: nothing here fetches, orders or mutates workspace state.
 */
import type { Bar, TfId } from './types.ts';
import type { Marker, PriceLevel } from './render.ts';
import { crossoverMarks, evaluateTrendDecision, movingAverageSeries, TREND_TIMEFRAME_SECONDS, validateTrendConfig, type TrendConfig } from '../../server/lib/trendcore.js';

const CFG: TrendConfig = validateTrendConfig({ requireMtf: false });
const EMPTY = { markers: [] as readonly Marker[], levels: [] as readonly PriceLevel[] } as const;
const CROSS_WINDOW_BARS = 200;
const MAX_PREFIX_EVALS = 12;

export interface TrendView { readonly markers: readonly Marker[]; readonly levels: readonly PriceLevel[] }

/* One-entry memo: pane snapshots rebuild on the refresh cycle, and the inputs
   (symbol, timeframe, closed count, last bar, minute) repeat between pushes. */
let cache: { readonly key: string; readonly view: TrendView } | null = null;

export function trendViewFor(symbol: string, tfId: TfId, closed: readonly Bar[], nowMs: number): TrendView {
  const sec = TREND_TIMEFRAME_SECONDS[tfId];
  if (sec === undefined || closed.length < 52) return EMPTY;
  const last = closed[closed.length - 1] as Bar;
  const key = symbol + '|' + tfId + '|' + closed.length + '|' + last.t + '|' + Math.floor(nowMs / 60000);
  if (cache !== null && cache.key === key) return cache.view;
  let view: TrendView;
  try {
    view = compute(symbol, tfId, sec, closed, nowMs);
  } catch {
    return EMPTY;
  }
  cache = { key, view };
  return view;
}

function compute(symbol: string, tfId: TfId, sec: number, closed: readonly Bar[], nowMs: number): TrendView {
  const candles = closed.map(b => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c }));
  const closes = candles.map(c => c.close);
  const mas = movingAverageSeries(closes, CFG);
  const fast = mas.ema[CFG.fastEma], slow = mas.ema[CFG.slowEma];
  if (!fast || !slow) return EMPTY;
  const n = candles.length;
  const windowStart = Math.max(0, n - 1 - CROSS_WINDOW_BARS);
  const marks = crossoverMarks(fast, slow).filter(mk => mk.index >= windowStart);
  const markers: Marker[] = marks.map(mk => {
    const bar = candles[mk.index] as { time: number };
    return {
      id: 'x-' + bar.time + '-' + mk.side, t: bar.time,
      kind: mk.side === 'UP' ? 'crossUp' : 'crossDown',
      color: mk.side === 'UP' ? '#2ECC8F' : '#F0616D',
      label: 'EMA(' + CFG.fastEma + ') crossed ' + (mk.side === 'UP' ? 'above' : 'below') + ' EMA(' + CFG.slowEma + ') on this closed ' + tfId + ' candle',
      future: false,
    };
  });
  /* Confirmed arrows: replay each recent crossover with only its own prefix. */
  for (const mk of marks.slice(-MAX_PREFIX_EVALS)) {
    const end = Math.min(n, mk.index + 2);
    const prefix = candles.slice(0, end);
    const bar = prefix[prefix.length - 1] as { time: number; low: number; high: number };
    let d: ReturnType<typeof evaluateTrendDecision>;
    try {
      d = evaluateTrendDecision({ symbol, timeframe: tfId, candles: prefix, nowMs: (bar.time + sec) * 1000, cfg: CFG });
    } catch { continue; }
    if ((d.state === 'BUY' || d.state === 'SELL') && d.crossover !== null && d.crossover.index === mk.index && d.strength !== null) {
      markers.push({
        id: 's-' + bar.time + '-' + d.state, t: bar.time,
        kind: d.state === 'BUY' ? 'buy' : 'sell',
        color: d.state === 'BUY' ? '#2ECC8F' : '#F0616D',
        price: d.state === 'BUY' ? bar.low : bar.high,
        label: d.state + ' — MA trend confirmed on this timeframe (strength ' + d.strength + ')',
        future: false,
      });
    }
  }
  /* Levels only for a plan the latest closed bar still confirms (and is fresh). */
  let levels: PriceLevel[] = [];
  try {
    const latest = evaluateTrendDecision({ symbol, timeframe: tfId, candles, nowMs, cfg: CFG });
    if ((latest.state === 'BUY' || latest.state === 'SELL') && latest.plan !== null) {
      levels = [
        { price: latest.plan.entry, label: 'Entry', color: '#E0B45C' },
        { price: latest.plan.stopLoss, label: 'SL', color: '#F0616D' },
        { price: latest.plan.tp1, label: 'TP1', color: '#2ECC8F' },
        { price: latest.plan.tp2, label: 'TP2', color: '#2ECC8F', dash: true },
      ];
    }
  } catch { levels = []; }
  return { markers, levels };
}
