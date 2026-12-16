/*
 * Market State chart: the Chart Desk renderer (chartdesk/render.ts drawBase /
 * drawCrosshair) fed with the SAME closed candles, SMC result and levels the
 * metrics were computed from — no second charting engine. The forming candle
 * is drawn and marked; it is never part of a calculation. Display only: no
 * marker or level here can start a transaction.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { compute, hasVolume } from '../chartdesk/indicators.ts';
import type { IndOut } from '../chartdesk/indicators.ts';
import { autoRange, clampViewport, drawBase, drawCrosshair, fitViewport, fmtPrice, indexAt, layoutOf, type Cross, type PriceLevel, type Scene, type Viewport } from '../chartdesk/render.ts';
import type { Bar, IndicatorInst, SmcLayer } from '../chartdesk/types.ts';
import { PALETTE } from '../chartdesk/types.ts';
import type { LiqLevel, TfAnalysis } from './analysis.ts';
import type { Layer } from './config.ts';
import type { MsSeries } from './types.ts';
import { MS_TF } from './types.ts';

const ind = (id: string, kind: IndicatorInst['kind'], params: Record<string, number>, color: string): IndicatorInst => ({ id, kind, params, color, visible: true });
const EMAS: readonly IndicatorInst[] = [
  ind('ms-ema9', 'EMA', { period: 9 }, '#F4F6FA'), ind('ms-ema20', 'EMA', { period: 20 }, '#E0B45C'), ind('ms-ema50', 'EMA', { period: 50 }, '#5FC9E0'),
  ind('ms-ema100', 'EMA', { period: 100 }, '#B58CFF'), ind('ms-ema200', 'EMA', { period: 200 }, '#F0616D')
];
const SMAS: readonly IndicatorInst[] = [ind('ms-sma50', 'SMA', { period: 50 }, '#7FA7FF'), ind('ms-sma200', 'SMA', { period: 200 }, '#FF7FA7')];
const RSI = ind('ms-rsi', 'RSI', { period: 14 }, '#B58CFF');
const MACD = ind('ms-macd', 'MACD', { fast: 12, slow: 26, signal: 9 }, '#5FC9E0');
const ATR = ind('ms-atr', 'ATR', { period: 14 }, '#E0B45C');
const VOL = ind('ms-vol', 'VOL', { sma: 20 }, '#8B95A7');

export interface ChartProps {
  readonly symbol: string;
  readonly series: MsSeries;
  readonly analysis: TfAnalysis;
  readonly context: readonly LiqLevel[];
  readonly layers: Readonly<Record<Layer, boolean>>;
  readonly digits: number;
  readonly lastPrice: number | null;
  readonly live: boolean;
}

export function MsChart(p: ChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const overRef = useRef<HTMLCanvasElement | null>(null);
  const vpRef = useRef<Viewport | null>(null);
  const crossRef = useRef<Cross | null>(null);
  const dragRef = useRef<{ x: number; right: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const [noCanvas, setNoCanvas] = useState(false);

  const bars: readonly Bar[] = useMemo(() => (p.series.forming ? [...p.series.closed, p.series.forming] : p.series.closed) as readonly Bar[], [p.series]);
  const tfSec = MS_TF[p.series.tf].sec;
  const L = p.layers;

  const scene: Scene | null = useMemo(() => {
    if (size.w < 10 || size.h < 10) return null;
    const out = (i: IndicatorInst): { inst: IndicatorInst; out: IndOut } => ({ inst: i, out: compute(bars, i) });
    const overlays = [...(L.ema ? EMAS : []), ...(L.sma ? SMAS : [])].map(out);
    const subs = [...(L.rsi ? [RSI] : []), ...(L.macd ? [MACD] : []), ...(L.atr ? [ATR] : []), ...(L.volume && hasVolume(bars) ? [VOL] : [])].slice(0, 3).map(out);
    const smcLayers: Record<SmcLayer, boolean> = { bos: L.bos, choch: L.choch, swings: L.swings, liquidity: L.liquidity, eqhl: L.liquidity, sweeps: L.sweeps, ob: L.zones, fvg: L.zones, pd: false, sd: false };
    const levels: PriceLevel[] = [];
    if (L.sr) for (const s of p.analysis.sr.slice(0, 6)) levels.push({ price: s.price, label: `${s.strength === 'MAJOR' ? 'Major' : 'Minor'} ${s.kind === 'SUPPORT' ? 'S' : 'R'}`, color: s.kind === 'SUPPORT' ? PALETTE.bull : PALETTE.bear, dash: s.strength === 'MINOR' });
    if (L.liquidity) for (const l of p.context.filter(x => x.status !== 'INVALIDATED').slice(0, 6)) levels.push({ price: l.price, label: l.kind, color: PALETTE.gold, dash: true });
    const st = p.series.status;
    const message: Scene['message'] = !bars.length
      ? { title: st === 'LOADING' ? 'Loading' : 'UNAVAILABLE', body: p.series.reason ?? 'No candles.', tone: st === 'LOADING' ? 'muted' : 'bad' }
      : st === 'INSUFFICIENT' ? { title: 'Not enough closed candles', body: p.series.reason ?? '', tone: 'warn' } : null;
    return {
      w: size.w, h: size.h, bars, display: bars, formingIndex: p.series.forming ? bars.length - 1 : -1, type: 'candles', tfSec, digits: p.digits, showVolume: false,
      overlays, subs, smc: p.analysis.smc, layers: smcLayers, drawings: [], selected: null, markers: [], watermark: '', message,
      lastPrice: p.lastPrice, lastPriceLive: p.live, compare: null, levels
    };
  }, [bars, size.w, size.h, L, p.analysis, p.context, p.series, p.digits, p.lastPrice, p.live, tfSec]);

  /* size tracking */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setSize({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* canvas support is known before any layout (a browser without 2D canvas gets a text fallback) */
  useEffect(() => {
    let ok = false;
    try { ok = !!baseRef.current?.getContext('2d'); } catch { ok = false; }
    if (!ok) setNoCanvas(true);
  }, []);

  /* a new timeframe / instrument starts with a fitted view */
  useEffect(() => { vpRef.current = null; }, [p.symbol, p.series.tf]);

  const ctxOf = (c: HTMLCanvasElement | null): CanvasRenderingContext2D | null => {
    if (!c) return null;
    let ctx: CanvasRenderingContext2D | null = null;
    try { ctx = c.getContext('2d'); } catch { ctx = null; }
    if (!ctx) return null;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  };
  const paintOver = () => {
    const s = scene, vp = vpRef.current, ctx = ctxOf(overRef.current);
    if (!s || !vp || !ctx) return;
    setHover(drawCrosshair(ctx, s, vp, crossRef.current, null));
  };
  const paint = () => {
    const s = scene, ctx = ctxOf(baseRef.current);
    if (!s) return;
    if (!ctx) { setNoCanvas(true); return; }
    const lay = layoutOf(s);
    let vp = vpRef.current ?? fitViewport(s.display.length, lay.plot.w, 140);
    vp = clampViewport(vp, s.display.length, lay.plot.w);
    if (vp.auto) { const r = autoRange(s, vp, lay.plot); if (r) vp = { ...vp, pLo: r.lo, pHi: r.hi }; }
    vpRef.current = vp;
    drawBase(ctx, s, vp);
    paintOver();
  };

  useEffect(() => {
    if (!scene) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    for (const c of [baseRef.current, overRef.current]) {
      if (!c) continue;
      const W = Math.floor(scene.w * dpr), H = Math.floor(scene.h * dpr);
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.style.width = scene.w + 'px'; c.style.height = scene.h + 'px'; }
    }
    paint();
  });

  const local = (e: { clientX: number; clientY: number }) => { const r = overRef.current?.getBoundingClientRect(); return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) }; };
  const onMove = (e: RPointerEvent) => {
    const s = scene, vp = vpRef.current;
    if (!s || !vp) return;
    const { x, y } = local(e);
    if (dragRef.current) { vpRef.current = { ...vp, right: dragRef.current.right + (x - dragRef.current.x) / vp.barW }; paint(); return; }
    const lay = layoutOf(s);
    crossRef.current = { x, y, inPlot: x < lay.axisX && y < lay.plot.h };
    paintOver();
  };
  const onDown = (e: RPointerEvent) => { const vp = vpRef.current; if (!vp) return; dragRef.current = { x: local(e).x, right: vp.right }; try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* jsdom */ } };
  const onUp = () => { dragRef.current = null; };
  const onLeave = () => { crossRef.current = null; dragRef.current = null; paintOver(); };
  useEffect(() => {
    const c = overRef.current;
    if (!c) return;
    const h = (e: WheelEvent) => {
      const s = scene, vp = vpRef.current;
      if (!s || !vp || !s.display.length) return;
      e.preventDefault();
      const { x } = local(e);
      const lay = layoutOf(s), n = s.display.length;
      const idx = indexAt(vp, lay.plot, n, Math.min(x, lay.axisX));
      const barW = Math.max(1.2, Math.min(60, vp.barW * Math.exp(-e.deltaY * 0.0015)));
      const right = (lay.plot.x + lay.plot.w - Math.min(x, lay.axisX)) / barW - (n - 1 - idx) - 0.5;
      vpRef.current = { ...vp, barW, right };
      paint();
    };
    c.addEventListener('wheel', h, { passive: false });
    return () => c.removeEventListener('wheel', h);
  });

  const k = hover ?? (bars.length ? bars.length - 1 : null);
  const b = k !== null ? bars[k] : undefined;
  const legend = b ? `${k === bars.length - 1 && p.series.forming ? 'FORMING (not in calculations)  ' : ''}${new Date(b.t * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC  O ${fmtPrice(b.o, p.digits)}  H ${fmtPrice(b.h, p.digits)}  L ${fmtPrice(b.l, p.digits)}  C ${fmtPrice(b.c, p.digits)}` : 'No candle';
  const label = `${p.symbol} ${MS_TF[p.series.tf].label} chart: ${p.series.closed.length} closed candles${p.series.forming ? ' and the forming candle' : ''}${L.ema ? ', EMA 9/20/50/100/200' : ''}${L.sr ? ', support and resistance' : ''}${L.bos || L.choch ? ', BOS / CHOCH' : ''}.`;
  return (
    <div className="ms2-chart">
      <div className="ms2-chart-legend mono" aria-live="off">{legend}</div>
      <div className="ms2-chart-wrap" ref={wrapRef} onDoubleClick={() => { vpRef.current = null; paint(); }}>
        <canvas ref={baseRef} className="ms2-canvas" role="img" aria-label={label} />
        <canvas ref={overRef} className="ms2-canvas ms2-over" aria-hidden="true" onPointerMove={onMove} onPointerDown={onDown} onPointerUp={onUp} onPointerLeave={onLeave} />
        {noCanvas && <div className="ms2-empty ms2-nocanvas">The chart needs a canvas-capable browser. {label}</div>}
      </div>
      <div className="ms2-hint">Wheel to zoom · drag to pan · double-click to refit. Volume pane {hasVolume(bars) ? 'available' : 'UNAVAILABLE (no provider volume)'}.</div>
    </div>
  );
}
