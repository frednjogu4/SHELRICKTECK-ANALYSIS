/*
 * Moving-average crossover monitor view for Chart Desk panes: the blue fast MA
 * and white slow MA lines (EMA 9 / EMA 21 by default) plus crossover markers,
 * all from the shared pure core (server/lib/macrossover.js) over CLOSED candles
 * only.
 *
 * - Taken (filter-passing) crossovers draw green BUY / red SELL arrows anchored
 *   at the crossover bar's low/high.
 * - Filtered crossovers (sideways market, price-side) draw grey cross markers
 *   labelled with the exact filter reason — shown for transparency, never
 *   presented as confirmed opportunities.
 * - A crossover only forming on the still-open candle draws an amber,
 *   future-flagged developing marker; it is never confirmed until that candle
 *   closes (no repainting: confirmed markers sit on closed bars).
 *
 * This complements the MEGA PRO trend view (trendview.ts, 21/50 gated scanner
 * logic): the monitor is the configurable 9/21 educational overlay with its own
 * sideways/false-signal accounting in the Market Command Centre dashboard.
 * Display only: nothing here fetches, orders or mutates workspace state.
 */
import type { Bar, TfId } from './types.ts';
import type { Marker } from './render.ts';
import { evaluateMaCrossover, validateMaConfig, type MaConfig } from '../../server/lib/macrossover.js';

const CFG: MaConfig = validateMaConfig({ includeHistory: false });
const EMPTY = { markers: [] as readonly Marker[], fast: [] as readonly (number | null)[], slow: [] as readonly (number | null)[] } as const;
const CROSS_WINDOW_BARS = 200;

export interface MaView {
  readonly markers: readonly Marker[];
  readonly fast: readonly (number | null)[];
  readonly slow: readonly (number | null)[];
}

/* One-entry memo: pane snapshots rebuild on the refresh cycle, and the inputs
   (symbol, timeframe, closed count, last bar, minute) repeat between pushes. */
let cache: { readonly key: string; readonly view: MaView } | null = null;

export function maViewFor(symbol: string, tfId: TfId, closed: readonly Bar[], forming: Bar | null, nowMs: number): MaView {
  if (closed.length < 52) return EMPTY;
  const last = closed[closed.length - 1] as Bar;
  const key = symbol + '|' + tfId + '|' + closed.length + '|' + last.t + '|' + (forming ? forming.t : 0) + '|' + Math.floor(nowMs / 60000);
  if (cache !== null && cache.key === key) return cache.view;
  let view: MaView;
  try {
    view = compute(closed, forming);
  } catch {
    return EMPTY;
  }
  cache = { key, view };
  return view;
}

function compute(closed: readonly Bar[], forming: Bar | null): MaView {
  const candles = closed.map(b => ({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c }));
  const r = evaluateMaCrossover({
    candles,
    config: CFG,
    ...(forming ? { currentCandle: { time: forming.t, open: forming.o, high: forming.h, low: forming.l, close: forming.c } } : {}),
  });
  if (!r.available || !r.fast || !r.slow) return EMPTY;
  const n = candles.length;
  const windowStart = Math.max(0, n - 1 - CROSS_WINDOW_BARS);
  const method = CFG.method, fastP = CFG.fastPeriod, slowP = CFG.slowPeriod;
  const markers: Marker[] = [];
  for (const c of r.classified) {
    if (c.index < windowStart) continue;
    const bar = closed[c.index] as Bar;
    if (c.taken) {
      markers.push({
        id: 'ma-' + bar.t + '-' + c.side, t: bar.t,
        kind: c.direction === 'BUY' ? 'buy' : 'sell',
        color: c.direction === 'BUY' ? '#2ECC8F' : '#F0616D',
        price: c.direction === 'BUY' ? bar.l : bar.h,
        label: c.direction + ' — ' + method + '(' + fastP + ') crossed ' + (c.side === 'UP' ? 'above' : 'below') + ' ' + method + '(' + slowP + ') on this closed candle (confirmed)',
        future: false,
      });
    } else {
      markers.push({
        id: 'ma-f-' + bar.t + '-' + c.side, t: bar.t,
        kind: c.side === 'UP' ? 'crossUp' : 'crossDown',
        color: '#8B95A7',
        label: 'Filtered crossover (' + c.filteredReasons.join(', ') + ') — unconfirmed, shown for transparency',
        future: false,
      });
    }
  }
  const dev = r.signal.developing;
  if (dev && forming) {
    markers.push({
      id: 'ma-dev-' + forming.t, t: forming.t,
      kind: dev.direction === 'BUY' ? 'crossUp' : 'crossDown',
      color: '#E0B45C',
      label: 'Developing ' + dev.direction + ' — ' + dev.detail,
      future: true,
    });
  }
  return { markers, fast: r.fast, slow: r.slow };
}
