/*
 * Pro Scalper chart: the Chart Desk renderer (chartdesk/render.ts drawBase /
 * drawCrosshair) — no second charting engine. It is fed with the SAME closed
 * candles, structure result and levels the signal engine used; indicator
 * lines are computed on the closed candles only (the forming candle is drawn,
 * marked, and has no indicator value), so every value on the chart equals the
 * value in the panels. Display only: no marker or level can start a
 * transaction.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { compute, hasVolume, type IndOut } from '../chartdesk/indicators.ts';
import { autoRange, clampViewport, drawBase, drawCrosshair, fitViewport, fmtPrice, indexAt, layoutOf, type Cross, type PriceLevel, type Scene, type Viewport } from '../chartdesk/render.ts';
import type { Bar, IndicatorInst, SmcLayer } from '../chartdesk/types.ts';
import { PALETTE } from '../chartdesk/types.ts';
import type { LiqLevel, TfAnalysis } from '../marketstate/analysis.ts';
import type { MsSeries } from '../marketstate/types.ts';
import { MS_TF } from '../marketstate/types.ts';
import { CHART_TFS, PS_LAYERS, PS_LAYER_LABEL, TF_LABEL, type ChartTf, type PsLayer, type PsSettings } from './config.ts';
import type { TargetsRead } from './engine.ts';

const ind = (id: string, kind: IndicatorInst['kind'], params: Record<string, number>, color: string): IndicatorInst => ({ id, kind, params, color, visible: true });

export interface PsChartProps {
  readonly symbol: string;
  readonly series: MsSeries;
  readonly analysis: TfAnalysis;
  readonly context: readonly LiqLevel[];
  readonly settings: PsSettings;
  readonly digits: number;
  readonly lastPrice: number | null;
  readonly live: boolean;
  readonly targets: TargetsRead | null;
  readonly signalTfLabel: string;
  onTf(tf: ChartTf): void;
  onLayer(layer: PsLayer, on: boolean): void;
}

/** Indicator output on the closed candles, padded with null for the forming candle. */
export function closedOnly(closed: readonly Bar[], formingCount: number, inst: IndicatorInst): { inst: IndicatorInst; out: IndOut } {
  const o = compute(closed, inst);
  if (!formingCount) return { inst, out: o };
  const lines = Object.fromEntries(Object.entries(o.lines).map(([k, l]) => [k, [...l, ...new Array(formingCount).fill(null)]]));
  return { inst, out: { ...o, lines } };
}

export function PsChart(p: PsChartProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const overRef = useRef<HTMLCanvasElement | null>(null);
  const vpRef = useRef<Viewport | null>(null);
  const crossRef = useRef<Cross | null>(null);
  const dragRef = useRef<{ x: number; right: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const [noCanvas, setNoCanvas] = useState(false);
  const [full, setFull] = useState(false);

  const closed = p.series.closed as readonly Bar[];
  const bars: readonly Bar[] = useMemo(() => (p.series.forming ? [...closed, p.series.forming] : closed) as readonly Bar[], [p.series, closed]);
  const tfSec = MS_TF[p.series.tf].sec;
  const L = p.settings.layers, P = p.settings.periods;

  const scene: Scene | null = useMemo(() => {
    if (size.w < 10 || size.h < 10) return null;
    const fc = p.series.forming ? 1 : 0;
    const out = (i: IndicatorInst) => closedOnly(closed, fc, i);
    const overlays = [
      ...(L.ema ? [ind('ps-ema9', 'EMA', { period: 9 }, '#F4F6FA'), ind('ps-ema20', 'EMA', { period: 20 }, '#E0B45C'), ind('ps-ema50', 'EMA', { period: 50 }, '#5FC9E0'), ind('ps-ema200', 'EMA', { period: p.settings.ema200.period }, '#F0616D')] : []),
      ...(L.psar ? [ind('ps-sar', 'SAR', { step: p.settings.psar.step, max: p.settings.psar.max }, '#B58CFF')] : [])
    ].map(out);
    const subs = [
      ...(L.macd ? [ind('ps-macd', 'MACD', { fast: P.macdFast, slow: P.macdSlow, signal: P.macdSignal }, '#5FC9E0')] : []),
      ...(L.rsi ? [ind('ps-rsi', 'RSI', { period: P.rsi }, '#B58CFF')] : []),
      ...(L.atr ? [ind('ps-atr', 'ATR', { period: P.atr }, '#E0B45C')] : []),
      ...(L.volume && hasVolume(bars) ? [ind('ps-vol', 'VOL', { sma: 20 }, '#8B95A7')] : [])
    ].slice(0, 3).map(out);
    const smcLayers: Record<SmcLayer, boolean> = { bos: L.bos, choch: L.bos, swings: L.swings, liquidity: L.liquidity, eqhl: L.liquidity, sweeps: L.liquidity, ob: false, fvg: false, pd: false, sd: false };
    const levels: PriceLevel[] = [];
    if (L.sr) for (const s of p.analysis.sr.slice(0, 6)) levels.push({ price: s.price, label: `${s.strength === 'MAJOR' ? 'Major' : 'Minor'} ${s.kind === 'SUPPORT' ? 'S' : 'R'}`, color: s.kind === 'SUPPORT' ? PALETTE.bull : PALETTE.bear, dash: s.strength === 'MINOR' });
    if (L.liquidity) for (const l of p.context.filter(x => x.status !== 'INVALIDATED').slice(0, 6)) levels.push({ price: l.price, label: l.kind, color: PALETTE.gold, dash: true });
    const t = p.targets;
    if (L.levels && t && t.available && t.entryLow !== null && t.entryHigh !== null && t.invalidation !== null) {
      levels.push({ price: t.entryHigh, label: `Entry zone (hypothetical, ${p.signalTfLabel})`, color: '#5FC9E0' });
      levels.push({ price: t.entryLow, label: 'Entry zone', color: '#5FC9E0', dash: true });
      levels.push({ price: t.invalidation, label: 'Invalidation (hypothetical)', color: PALETTE.bear });
      for (const x of t.targets) levels.push({ price: x.price, label: `Target ${x.label} (hypothetical)`, color: PALETTE.bull, dash: true });
    }
    const st = p.series.status;
    const message: Scene['message'] = !bars.length
      ? { title: st === 'LOADING' ? 'Loading' : 'UNAVAILABLE', body: p.series.reason ?? 'No candles.', tone: st === 'LOADING' ? 'muted' : 'bad' }
      : st === 'INSUFFICIENT' ? { title: 'Not enough closed candles', body: p.series.reason ?? '', tone: 'warn' } : null;
    return {
      w: size.w, h: size.h, bars, display: bars, formingIndex: p.series.forming ? bars.length - 1 : -1, type: 'candles', tfSec, digits: p.digits, showVolume: false,
      overlays, subs, smc: p.analysis.smc, layers: smcLayers, drawings: [], selected: null, markers: [], watermark: '', message,
      lastPrice: p.lastPrice, lastPriceLive: p.live, compare: null, levels
    };
  }, [bars, closed, size.w, size.h, L, P, p.analysis, p.context, p.series, p.digits, p.lastPrice, p.live, p.targets, p.settings.ema200.period, p.settings.psar, p.signalTfLabel, tfSec]);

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
  useEffect(() => { let ok = false; try { ok = !!baseRef.current?.getContext('2d'); } catch { ok = false; } if (!ok) setNoCanvas(true); }, []);
  useEffect(() => { vpRef.current = null; }, [p.symbol, p.series.tf]);
  useEffect(() => {
    const doc = shellRef.current?.ownerDocument;
    if (!doc) return;
    const h = () => { if (!doc.fullscreenElement && full) setFull(false); };
    doc.addEventListener('fullscreenchange', h);
    return () => doc.removeEventListener('fullscreenchange', h);
  }, [full]);

  const ctxOf = (c: HTMLCanvasElement | null): CanvasRenderingContext2D | null => {
    if (!c) return null;
    let ctx: CanvasRenderingContext2D | null = null;
    try { ctx = c.getContext('2d'); } catch { ctx = null; }
    if (!ctx) return null;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  };
  const paintOver = () => { const s = scene, vp = vpRef.current, ctx = ctxOf(overRef.current); if (!s || !vp || !ctx) return; setHover(drawCrosshair(ctx, s, vp, crossRef.current, null)); };
  const paint = () => {
    const s = scene, ctx = ctxOf(baseRef.current);
    if (!s) return;
    if (!ctx) { setNoCanvas(true); return; }
    const lay = layoutOf(s);
    let vp = vpRef.current ?? fitViewport(s.display.length, lay.plot.w, 120);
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
  const zoom = (factor: number) => { const vp = vpRef.current; if (!vp) return; vpRef.current = { ...vp, barW: Math.max(1.2, Math.min(60, vp.barW * factor)) }; paint(); };
  const pan = (barsBy: number) => { const vp = vpRef.current; if (!vp) return; vpRef.current = { ...vp, right: vp.right + barsBy }; paint(); };
  const reset = () => { vpRef.current = null; paint(); };
  const toggleFull = () => {
    const el = shellRef.current, doc = el?.ownerDocument;
    if (!el || !doc) return;
    if (full) { setFull(false); try { if (doc.fullscreenElement) void doc.exitFullscreen(); } catch { /* not supported */ } return; }
    setFull(true);
    try { if (el.requestFullscreen) void el.requestFullscreen().catch(() => { /* CSS full-window fallback stays */ }); } catch { /* CSS fallback */ }
  };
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
  const label = `${p.symbol} ${TF_LABEL[p.series.tf]} chart: ${p.series.closed.length} closed candles${p.series.forming ? ' and the forming candle' : ''}${L.ema ? ', EMA 9/20/50/200' : ''}${L.psar ? ', Parabolic SAR' : ''}${L.levels && p.targets?.available ? ', hypothetical entry, invalidation and targets' : ''}.`;
  const volOk = hasVolume(bars);
  return (
    <div className={'ps2-chart' + (full ? ' ps2-full' : '')} ref={shellRef}>
      <div className="ps2-chart-bar">
        <div className="ps2-seg" role="group" aria-label="Chart timeframe">
          {CHART_TFS.map(tf => <button key={tf} type="button" aria-pressed={p.series.tf === tf} onClick={() => p.onTf(tf)}>{TF_LABEL[tf]}</button>)}
        </div>
        <div className="ps2-seg" role="group" aria-label="Chart navigation">
          <button type="button" onClick={() => zoom(1.25)} aria-label="Zoom in">+</button>
          <button type="button" onClick={() => zoom(0.8)} aria-label="Zoom out">−</button>
          <button type="button" onClick={() => pan(40)} aria-label="Show older candles">◀ Older</button>
          <button type="button" onClick={() => pan(-40)} aria-label="Show newer candles">Newer ▶</button>
          <button type="button" onClick={reset}>Reset</button>
          <button type="button" onClick={toggleFull} aria-pressed={full}>{full ? 'Exit full screen' : 'Full screen'}</button>
        </div>
      </div>
      <div className="ps2-layers" role="group" aria-label="Chart layers">
        {PS_LAYERS.map(l => {
          const dis = l === 'volume' && !volOk;
          return <label key={l} className={dis ? 'dis' : ''} title={dis ? 'UNAVAILABLE — these candles carry no provider volume' : undefined}><input type="checkbox" checked={L[l] && !dis} disabled={dis} onChange={e => p.onLayer(l, e.target.checked)} />{PS_LAYER_LABEL[l]}</label>;
        })}
      </div>
      <div className="ps2-chart-legend mono" aria-live="off">{legend}</div>
      <div className="ps2-chart-wrap" ref={wrapRef} onDoubleClick={reset}>
        <canvas ref={baseRef} className="ps2-canvas" role="img" aria-label={label} />
        <canvas ref={overRef} className="ps2-canvas ps2-over" aria-hidden="true" onPointerMove={onMove} onPointerDown={onDown} onPointerUp={onUp} onPointerLeave={onLeave} />
        {noCanvas && <div className="ps2-empty ps2-nocanvas">The chart needs a canvas-capable browser. {label}</div>}
      </div>
      <div className="ps2-hint">Same closed candles as the signal engine · forming candle drawn but never calculated · wheel / buttons zoom, drag pans, double-click resets · up to 3 indicator panes · volume {volOk ? 'from the provider' : 'UNAVAILABLE (no provider volume)'}.</div>
    </div>
  );
}
