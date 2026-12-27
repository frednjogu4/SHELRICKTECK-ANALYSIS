/*
 * One chart of the desk: two stacked canvases (base + crosshair overlay), a
 * plain-text legend, and pointer / wheel / keyboard / touch interaction —
 * zoom, pan, price- and time-axis scaling, auto-fit, reset, jump to latest,
 * drawing creation, selection, moving and resizing. Clicking an alert or news
 * marker opens its details; markers never start anything else.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DeskStore, PaneView } from './store.ts';
import type { Bar, DrawKind, Drawing, Pt } from './types.ts';
import { CHART_TYPE_LABEL } from './types.ts';
import { TF } from './timeframes.ts';
import { DRAW_POINTS, newDrawingId, setPoint } from './drawings.ts';
import { indLabel } from './indicators.ts';
import {
  AXIS_W, autoRange, clampViewport, drawBase, drawCrosshair, drawDraft, fitViewport, fmtPrice, hitDrawing, indexAt, indexOfTime,
  layoutOf, markerRects, priceAt, timeOfIndex, observeSize, type PriceLevel, type Scene, type Viewport
} from './render.ts';

interface Props { readonly store: DeskStore; readonly pane: PaneView; readonly active: boolean; readonly tool: DrawKind | null; readonly selectedId: string | null; readonly single: boolean; readonly referenceMount: (el: HTMLElement, symbol: string, tf: string) => void; readonly levels?: readonly PriceLevel[] | undefined }

type Drag =
  | { kind: 'pan'; x0: number; y0: number; vp: Viewport; moved: boolean }
  | { kind: 'scaleY'; y0: number; vp: Viewport }
  | { kind: 'scaleX'; x0: number; vp: Viewport }
  | { kind: 'move'; id: string; x0: number; y0: number; t0: number; p0: number; orig: Drawing; moved: boolean }
  | { kind: 'handle'; id: string; point: number; orig: Drawing; moved: boolean }
  | { kind: 'draft'; x0: number; y0: number; moved: boolean }
  | { kind: 'pinch'; d0: number; vp: Viewport };

const statusTone = (s: string): string => (s === 'OK' ? 'good' : s === 'STALE' || s === 'INSUFFICIENT' || s === 'QUEUED' || s === 'LOADING' ? 'warn' : 'bad');

export function ChartPane({ store, pane, active, tool, selectedId, single, referenceMount, levels }: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const overRef = useRef<HTMLCanvasElement | null>(null);
  const legendRef = useRef<HTMLDivElement | null>(null);
  const refRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const sceneRef = useRef<Scene | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const draftRef = useRef<{ d: Drawing; next: number } | null>(null);
  const crossRef = useRef<{ x: number; y: number; inPlot: boolean } | null>(null);
  const syncTRef = useRef<number | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moreAskedRef = useRef(0);
  const [, force] = useState(0);
  const i = pane.index;
  const tfSec = Math.min(TF[pane.cfg.tf].sec, 2678400);
  const vpKey = `${pane.cfg.symbol}|${pane.cfg.tf}|${pane.series.source}|${pane.cfg.mode}`;

  /* size */
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const off = observeSize(el, () => { const r = el.getBoundingClientRect(); setSize({ w: Math.max(0, Math.floor(r.width)), h: Math.max(0, Math.floor(r.height)) }); });
    const r = el.getBoundingClientRect(); setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
    return off;
  }, []);

  /* reference widget mode (third-party display chart) */
  useEffect(() => {
    if (pane.cfg.mode !== 'reference' || !refRef.current) return;
    referenceMount(refRef.current, pane.inst?.appSymbol ?? pane.cfg.symbol, pane.cfg.tf);
  }, [pane.cfg.mode, pane.cfg.symbol, pane.cfg.tf, pane.inst, referenceMount]);

  const getVp = (): Viewport | null => store.viewport(i);
  const scene = (): Scene | null => sceneRef.current;

  const ctxOf = (c: HTMLCanvasElement | null): CanvasRenderingContext2D | null => {
    if (!c) return null;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  };

  const paintLegend = (hoverI: number | null) => {
    const el = legendRef.current, s = scene();
    if (!el || !s) return;
    const n = s.bars.length;
    const k = hoverI ?? (n ? n - 1 : null);
    const ohlc = el.querySelector('[data-cd-ohlc]');
    if (!ohlc) return;
    if (k === null || !s.bars[k]) { ohlc.textContent = 'O N/A  H N/A  L N/A  C N/A'; return; }
    const b = s.bars[k] as Bar, d = s.digits;
    const prev = k > 0 ? (s.bars[k - 1] as Bar).c : null;
    const ch = prev !== null ? ((b.c - prev) / prev) * 100 : null;
    ohlc.textContent = `${k === s.formingIndex ? 'FORMING  ' : ''}O ${fmtPrice(b.o, d)}  H ${fmtPrice(b.h, d)}  L ${fmtPrice(b.l, d)}  C ${fmtPrice(b.c, d)}${ch !== null ? `  ${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%` : ''}${typeof b.v === 'number' ? `  V ${b.v}` : ''}`;
    ohlc.setAttribute('data-tone', b.c >= b.o ? 'bull' : 'bear');
    const ind = el.querySelector('[data-cd-ind]');
    if (ind) ind.textContent = s.overlays.filter(o => o.inst.visible).map(o => {
      const vals = Object.values(o.out.lines).map(ln => ln[k]).filter((v): v is number => typeof v === 'number');
      return `${indLabel(o.inst)} ${o.out.unavailable ? 'UNAVAILABLE' : vals.length ? vals.map(v => fmtPrice(v, d)).join('/') : 'N/A'}`;
    }).join('   ');
  };

  const paintOverlay = () => {
    const s = scene(), vp = getVp(), ctx = ctxOf(overRef.current);
    if (!s || !vp || !ctx) return;
    const hoverI = drawCrosshair(ctx, s, vp, crossRef.current, crossRef.current ? null : syncTRef.current);
    if (draftRef.current) drawDraft(ctx, s, vp, draftRef.current.d);
    paintLegend(hoverI);
  };

  /* base layer draw */
  const paintBase = () => {
    const s = scene(), ctx = ctxOf(baseRef.current);
    let vp = getVp();
    if (!s || !ctx || !vp) return;
    const L = layoutOf(s);
    vp = clampViewport(vp, s.display.length, L.plot.w);
    if (vp.auto) { const r = autoRange(s, vp, L.plot); if (r) vp = { ...vp, pLo: r.lo, pHi: r.hi }; }
    store.setViewport(i, vp, vpKey);
    const { renderMs } = drawBase(ctx, s, vp);
    store.reportRender(renderMs);
    paintOverlay();
    store.viewChanged(i);
  };

  /* build the scene from the pane view */
  useLayoutEffect(() => {
    if (pane.cfg.mode !== 'desk' || size.w < 10 || size.h < 10) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    for (const c of [baseRef.current, overRef.current]) {
      if (!c) continue;
      const W = Math.floor(size.w * dpr), H = Math.floor(size.h * dpr);
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.style.width = size.w + 'px'; c.style.height = size.h + 'px'; }
    }
    const ser = pane.series;
    const status = ser.status;
    const msg: Scene['message'] =
      status === 'UNAVAILABLE' ? { title: 'UNAVAILABLE', body: ser.error || pane.sourceReason, tone: 'bad' }
      : status === 'ERROR' ? { title: 'Candle history unavailable', body: `${ser.error ?? 'Request failed.'} ${ser.note}`, tone: 'bad' }
      : (status === 'LOADING' || status === 'QUEUED') && !ser.bars.length ? { title: status === 'QUEUED' ? 'Queued' : 'Loading', body: ser.note, tone: 'muted' }
      : status === 'INSUFFICIENT' ? { title: 'Not enough candles', body: ser.note, tone: 'warn' }
      : null;
    const last = ser.bars[ser.bars.length - 1];
    sceneRef.current = {
      w: size.w, h: size.h, bars: ser.bars, display: pane.display, formingIndex: ser.formingIndex, type: pane.cfg.chartType, tfSec, digits: pane.inst?.digits ?? 2,
      showVolume: pane.cfg.showVolume, overlays: pane.overlays, subs: pane.subs.filter(x => x.inst.visible), smc: pane.smc, layers: pane.cfg.smc,
      drawings: pane.drawings, selected: selectedId, markers: pane.markers, watermark: `${pane.cfg.symbol} · ${TF[pane.cfg.tf].short}`, message: msg,
      lastPrice: last ? last.c : null, lastPriceLive: ser.liveTick,
      compare: pane.compare && pane.compare.closes.length ? { label: pane.compare.label, closes: pane.compare.closes as (number | null)[] } : null,
      levels, maFast: pane.maFast, maSlow: pane.maSlow
    };
    let vp = getVp();
    if (!vp || store.viewportKey(i) !== vpKey) {
      const plotW = Math.max(40, size.w - AXIS_W);
      vp = fitViewport(ser.bars.length, plotW, single ? 180 : 110);
      store.setViewport(i, vp, vpKey);
    }
    paintBase();
  });

  /* crosshair / time sync from other panes */
  useEffect(() => {
    const offCross = store.onCross((src, t) => { if (src === i) return; syncTRef.current = t; if (!crossRef.current) paintOverlay(); });
    const offTime = store.onTime((src, rightT, barW) => {
      if (src === i) return;
      const s = scene(), vp = getVp();
      if (!s || !vp || !s.bars.length) return;
      const n = s.bars.length, idx = indexOfTime(s.bars, tfSec, rightT);
      store.setViewport(i, { ...vp, barW: Math.max(1.2, Math.min(60, barW)), right: n - 1 - idx }, vpKey);
      paintBase();
    });
    return () => { offCross(); offTime(); };
  });

  /* ---------------- interaction ---------------- */
  const local = (e: { clientX: number; clientY: number }) => {
    const r = (overRef.current as HTMLCanvasElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toPt = (x: number, y: number): Pt | null => {
    const s = scene(), vp = getVp();
    if (!s || !vp || !s.bars.length) return null;
    const L = layoutOf(s);
    const idx = indexAt(vp, L.plot, s.display.length, x);
    return { t: timeOfIndex(s.bars, tfSec, idx), p: priceAt(vp, L.plot, Math.max(L.plot.y, Math.min(L.plot.y + L.plot.h, y))) };
  };
  const broadcastTime = () => {
    const s = scene(), vp = getVp();
    if (!s || !vp || !s.bars.length) return;
    const n = s.bars.length;
    store.timeSync(i, timeOfIndex(s.bars, tfSec, n - 1 - vp.right), vp.barW);
  };
  const maybeLoadMore = () => {
    const s = scene(), vp = getVp();
    if (!s || !vp || !pane.canLoadMore) return;
    const L = layoutOf(s);
    const leftIdx = indexAt(vp, L.plot, s.display.length, L.plot.x);
    const now = Date.now();
    if (leftIdx < 5 && now - moreAskedRef.current > 5000) { moreAskedRef.current = now; if (store.more(i)) store.flash('Loading older history (larger candle window)…'); }
  };
  const setVp = (vp: Viewport) => { const s = scene(); if (!s) return; store.setViewport(i, clampViewport(vp, s.display.length, layoutOf(s).plot.w), vpKey); paintBase(); };

  const finishDraft = () => {
    const dr = draftRef.current;
    if (!dr) return;
    draftRef.current = null;
    store.addDrawing(i, { ...dr.d, createdAt: Date.now(), updatedAt: Date.now() });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = scene(), vp = getVp();
    if (!s || !vp) return;
    store.setActive(i);
    (e.target as HTMLCanvasElement).setPointerCapture?.(e.pointerId);
    const { x, y } = local(e);
    pointers.current.set(e.pointerId, { x, y });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      dragRef.current = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), vp };
      return;
    }
    const L = layoutOf(s);
    if (x > L.axisX) { dragRef.current = { kind: 'scaleY', y0: y, vp }; return; }
    if (y > L.time.y) { dragRef.current = { kind: 'scaleX', x0: x, vp }; return; }
    if (y > L.plot.y + L.plot.h) { dragRef.current = { kind: 'pan', x0: x, y0: y, vp, moved: false }; return; }
    if (tool && s.bars.length) {
      const p = toPt(x, y);
      if (!p) return;
      const need = DRAW_POINTS[tool];
      if (!draftRef.current) {
        const d: Drawing = { id: newDrawingId(), kind: tool, pts: Array.from({ length: need }, () => p), color: tool === 'liquidity' ? '#5FC9E0' : '#E0B45C', width: 2, text: tool === 'text' ? 'Note' : tool === 'structure' ? 'BOS' : tool === 'liquidity' ? 'BSL' : '', hidden: false, locked: false, createdAt: Date.now(), updatedAt: Date.now() };
        draftRef.current = { d, next: 1 };
        if (need === 1) { finishDraft(); return; }
        dragRef.current = { kind: 'draft', x0: x, y0: y, moved: false };
      } else {
        const dr = draftRef.current;
        dr.d = setPoint(dr.d, dr.next, p, Date.now());
        dr.next++;
        if (dr.next >= need) finishDraft(); else { dr.d = setPoint(dr.d, dr.next, p, Date.now()); dragRef.current = { kind: 'draft', x0: x, y0: y, moved: false }; }
      }
      paintOverlay();
      return;
    }
    /* markers */
    const mk = markerRects(s, vp).find(r => Math.hypot(r.x - x, r.y - y) <= r.r + 3);
    if (mk) { store.openMarker(i, mk.m); return; }
    /* drawings */
    const hit = hitDrawing(s, vp, x, y);
    if (hit) {
      store.select(i, hit.id);
      const d = s.drawings.find(z => z.id === hit.id);
      if (d && !d.locked) {
        const p = toPt(x, y);
        dragRef.current = hit.point !== null ? { kind: 'handle', id: d.id, point: hit.point, orig: d, moved: false } : { kind: 'move', id: d.id, x0: x, y0: y, t0: p?.t ?? 0, p0: p?.p ?? 0, orig: d, moved: false };
      }
      return;
    }
    if (selectedId) store.select(i, null);
    dragRef.current = { kind: 'pan', x0: x, y0: y, vp, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = scene();
    if (!s) return;
    const { x, y } = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x, y });
    const L = layoutOf(s);
    const inPlot = x >= 0 && x <= L.axisX && y >= 0 && y <= L.time.y;
    crossRef.current = { x: Math.min(x, L.axisX), y, inPlot };
    const dg = dragRef.current;
    const vp = getVp();
    if (dg && vp) {
      const n = s.display.length;
      switch (dg.kind) {
        case 'pinch': {
          if (pointers.current.size < 2) break;
          const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (dg.d0 > 0) setVp({ ...dg.vp, barW: dg.vp.barW * (d / dg.d0) });
          break;
        }
        case 'pan': {
          const dx = x - dg.x0, dy = y - dg.y0;
          if (Math.abs(dx) + Math.abs(dy) > 2) dg.moved = true;
          const next: Viewport = { ...dg.vp, right: dg.vp.right + dx / dg.vp.barW };
          if (!dg.vp.auto) { const span = dg.vp.pHi - dg.vp.pLo, dp = (dy / L.plot.h) * span; next.pLo = dg.vp.pLo + dp; next.pHi = dg.vp.pHi + dp; }
          setVp(next);
          break;
        }
        case 'scaleY': {
          const f = Math.exp((y - dg.y0) * 0.006);
          const mid = (dg.vp.pHi + dg.vp.pLo) / 2, half = ((dg.vp.pHi - dg.vp.pLo) / 2) * f;
          setVp({ ...dg.vp, auto: false, pLo: mid - half, pHi: mid + half });
          break;
        }
        case 'scaleX': setVp({ ...dg.vp, barW: dg.vp.barW * Math.exp((x - dg.x0) * 0.008) }); break;
        case 'move': {
          const p = toPt(x, y);
          if (!p) break;
          dg.moved = true;
          const idx0 = indexOfTime(s.bars, tfSec, dg.t0), idx1 = indexAt(vp, L.plot, n, x);
          const d = dg.orig;
          const moved = { ...d, pts: d.pts.map(q => ({ t: timeOfIndex(s.bars, tfSec, indexOfTime(s.bars, tfSec, q.t) + Math.round(idx1 - idx0)), p: q.p + (p.p - dg.p0) })) };
          sceneRef.current = { ...s, drawings: s.drawings.map(z => (z.id === d.id ? moved : z)) };
          paintBase();
          break;
        }
        case 'handle': {
          const p = toPt(x, y);
          if (!p) break;
          dg.moved = true;
          const updated = setPoint(dg.orig, dg.point, p, Date.now());
          sceneRef.current = { ...s, drawings: s.drawings.map(z => (z.id === dg.id ? updated : z)) };
          paintBase();
          break;
        }
        case 'draft': {
          if (Math.abs(x - dg.x0) + Math.abs(y - dg.y0) > 4) dg.moved = true;
          break;
        }
      }
    }
    if (draftRef.current) { const p = toPt(x, y); if (p) draftRef.current.d = setPoint(draftRef.current.d, draftRef.current.next, p, Date.now()); }
    const ovl = overRef.current;
    if (ovl) ovl.style.cursor = tool ? 'crosshair' : x > L.axisX ? 'ns-resize' : y > L.time.y ? 'ew-resize' : dg?.kind === 'pan' ? 'grabbing' : 'crosshair';
    paintOverlay();
    if (inPlot && s.bars.length && vp) {
      const hi = Math.max(0, Math.min(s.bars.length - 1, Math.round(indexAt(vp, L.plot, s.display.length, x))));
      store.cross(i, (s.bars[hi] as Bar).t);
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
    const dg = dragRef.current;
    dragRef.current = null;
    const s = scene();
    if (!dg || !s) return;
    if (dg.kind === 'pan' || dg.kind === 'scaleX' || dg.kind === 'pinch') { broadcastTime(); maybeLoadMore(); }
    if (dg.kind === 'move' && dg.moved) { const d = s.drawings.find(z => z.id === dg.id); if (d) store.updateDrawing(i, { ...d, updatedAt: Date.now() }); }
    if (dg.kind === 'handle' && dg.moved) { const d = s.drawings.find(z => z.id === dg.id); if (d) store.updateDrawing(i, { ...d, updatedAt: Date.now() }); }
    if (dg.kind === 'draft' && dg.moved && draftRef.current) {
      /* press-drag-release places the next point where the pointer was released */
      const dr = draftRef.current, { x, y } = local(e), p = toPt(x, y);
      if (p) { dr.d = setPoint(dr.d, dr.next, p, Date.now()); dr.next++; if (dr.next >= DRAW_POINTS[dr.d.kind]) finishDraft(); else dr.d = setPoint(dr.d, dr.next, p, Date.now()); }
      paintOverlay();
    }
  };
  const onLeave = () => { crossRef.current = null; store.cross(i, null); paintOverlay(); };

  const onWheel = (e: WheelEvent) => {
    const s = scene(), vp = getVp();
    if (!s || !vp || !s.display.length) return;
    e.preventDefault();
    const { x } = local(e);
    const L = layoutOf(s), n = s.display.length;
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { setVp({ ...vp, right: vp.right - (e.shiftKey ? e.deltaY : e.deltaX) / vp.barW }); broadcastTime(); maybeLoadMore(); return; }
    const idx = indexAt(vp, L.plot, n, Math.min(x, L.axisX));
    const barW = Math.max(1.2, Math.min(60, vp.barW * Math.exp(-e.deltaY * 0.0015)));
    const right = (L.plot.x + L.plot.w - Math.min(x, L.axisX)) / barW - (n - 1 - idx) - 0.5;
    setVp({ ...vp, barW, right });
    broadcastTime();
    maybeLoadMore();
  };
  useEffect(() => {
    const c = overRef.current;
    if (!c) return;
    const h = (e: WheelEvent) => onWheel(e);
    c.addEventListener('wheel', h, { passive: false });
    return () => c.removeEventListener('wheel', h);
  });

  const onDouble = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const s = scene(), vp = getVp();
    if (!s || !vp) return;
    const { x, y } = local(e);
    const L = layoutOf(s);
    if (x > L.axisX) setVp({ ...vp, auto: true });
    else if (y <= L.time.y && !tool) { store.setViewport(i, fitViewport(s.bars.length, L.plot.w, single ? 180 : 110), vpKey); paintBase(); broadcastTime(); }
  };

  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const s = scene(), vp = getVp();
    if (!s || !vp) return;
    const L = layoutOf(s);
    if (e.key === 'Escape') { draftRef.current = null; store.setTool(null); store.select(i, null); paintOverlay(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) { e.preventDefault(); store.deleteDrawing(i, selectedId); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); setVp({ ...vp, right: vp.right - 5 }); broadcastTime(); maybeLoadMore(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setVp({ ...vp, right: vp.right + 5 }); broadcastTime(); }
    else if (e.key === '+' || e.key === '=') setVp({ ...vp, barW: vp.barW * 1.2 });
    else if (e.key === '-') setVp({ ...vp, barW: vp.barW / 1.2 });
    else if (e.key === 'Home' || e.key === 'End') { setVp({ ...vp, right: 3 }); broadcastTime(); }
    else if (e.key === '0') { store.setViewport(i, fitViewport(s.bars.length, L.plot.w, single ? 180 : 110), vpKey); paintBase(); }
  };

  /* toolbar actions exposed to the desk header of this pane */
  const act = {
    fit: () => { const s = scene(); if (!s) return; store.setViewport(i, fitViewport(s.bars.length, layoutOf(s).plot.w, single ? 180 : 110), vpKey); paintBase(); broadcastTime(); },
    autoScale: () => { const vp = getVp(); if (vp) setVp({ ...vp, auto: true }); },
    latest: () => { const vp = getVp(); if (vp) { setVp({ ...vp, right: 3 }); broadcastTime(); } },
    zoom: (f: number) => { const vp = getVp(); if (vp) setVp({ ...vp, barW: vp.barW * f }); },
    full: () => { const el = wrapRef.current?.parentElement; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen?.(); else void el.requestFullscreen?.().catch(() => store.flash('Fullscreen is not allowed in this browser frame.', 'warn')); }
  };
  useEffect(() => { (paneActions as Map<number, typeof act>).set(i, act); return () => { paneActions.delete(i); }; });
  useEffect(() => { force(x => x + 1); }, [active]);

  const ser = pane.series;
  const vpNow = getVp();
  const hiddenRight = vpNow ? vpNow.right < -2 : false;
  return (
    <div className={`cd-pane${active ? ' is-active' : ''}`} data-cd-pane={i} onMouseDown={() => store.setActive(i)}>
      <div className="cd-pane-head" ref={legendRef}>
        <div className="cd-legend-row">
          <b className="cd-sym">{pane.cfg.symbol}</b>
          <span className="cd-tf">{TF[pane.cfg.tf].short}</span>
          <span className="cd-ct">{CHART_TYPE_LABEL[pane.cfg.chartType]}</span>
          {pane.cfg.mode === 'desk' ? <span className={`cd-badge ${statusTone(ser.status)}`} title={ser.note || ser.error || ''}>{ser.status === 'OK' ? (pane.marketOpen ? (ser.liveTick ? 'LIVE TICK' : 'CANDLES OK') : 'MARKET CLOSED') : ser.status}</span> : <span className="cd-badge muted">REFERENCE · DISPLAY ONLY</span>}
          {ser.built ? <span className="cd-badge muted" title={ser.derivation ?? ''}>BUILT FROM {ser.built.from}</span> : null}
          {ser.awaitingProvider ? <span className="cd-badge warn" title="A new candle opened on the live tick; the provider has not sent it yet. Nothing is drawn in its place.">AWAITING PROVIDER CANDLE</span> : null}
        </div>
        {pane.cfg.mode === 'desk' ? <div className="cd-legend-row cd-ohlc" data-cd-ohlc="" /> : null}
        {pane.cfg.mode === 'desk' && pane.overlays.length ? <div className="cd-legend-row cd-ind" data-cd-ind="" /> : null}
      </div>
      {pane.cfg.mode === 'desk' ? (
        <div className="cd-canvas-wrap" ref={wrapRef} tabIndex={0} onKeyDown={onKey} aria-label={`Chart ${pane.cfg.symbol} ${TF[pane.cfg.tf].label}. Arrow keys pan, plus and minus zoom, Home jumps to the latest candle, 0 resets the view.`}>
          <canvas ref={baseRef} className="cd-canvas" aria-hidden="true" />
          <canvas ref={overRef} className="cd-canvas cd-over" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onPointerLeave={onLeave} onDoubleClick={onDouble} />
          {hiddenRight ? <button type="button" className="cd-latest" onClick={act.latest} title="Jump to the latest candle">Latest ›</button> : null}
          <div className="cd-foot">
            <span>{ser.feed || (ser.source ? 'Provider candles' : 'No source')}</span>
            {ser.fetchedAt ? <span>fetched {new Date(ser.fetchedAt).toLocaleTimeString()}</span> : null}
            {ser.closedCount ? <span>{ser.closedCount} closed{ser.formingIndex >= 0 ? ' + 1 forming' : ''}</span> : null}
            {ser.volume === 'TICK' ? <span>tick volume (MT5)</span> : ser.volume === 'NONE' && ser.bars.length ? <span>no volume from provider</span> : null}
          </div>
        </div>
      ) : (
        <div className="cd-canvas-wrap cd-ref" ref={el => { wrapRef.current = el; refRef.current = el; }}>
        </div>
      )}
    </div>
  );
}

/** Per-pane view actions (fit, auto-scale, latest, zoom, fullscreen), used by the desk toolbar. */
export const paneActions = new Map<number, { fit(): void; autoScale(): void; latest(): void; zoom(f: number): void; full(): void }>();
