/*
 * Chart Desk canvas engine (original SHELRICKTECK renderer, no third-party
 * charting code). Two layers per chart: the base layer (series, indicators,
 * overlays, drawings, axes) is redrawn only when its inputs change; the
 * overlay layer (crosshair, hover labels, drawing preview) is redrawn on
 * pointer movement — so moving the mouse never repaints the candles.
 *
 * Coordinates: bars are addressed by index; the rightmost bar sits
 * `vp.right` bars left of the price axis. Drawings are anchored by (time,
 * price) and mapped through the bar times, extrapolating with the timeframe
 * length beyond either end.
 */
import type { Bar, ChartType, Drawing, IndicatorInst, Pt, SmcLayer } from './types.ts';
import { PALETTE } from './types.ts';
import type { IndOut, Line } from './indicators.ts';
import { IND_DEFS, indLabel, volumeProfile, paramOf } from './indicators.ts';
import type { SmcResult } from './smc.ts';
import { DRAW_POINTS, FIB_CHANNEL, FIB_EXTEND, FIB_FAN, FIB_RETRACE, distSeg } from './drawings.ts';

export interface Viewport { barW: number; right: number; auto: boolean; pLo: number; pHi: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type MarkerKind = 'alert' | 'news' | 'buy' | 'sell' | 'crossUp' | 'crossDown';
export interface Marker { readonly id: string; readonly t: number; readonly kind: MarkerKind; readonly color: string; readonly label: string; readonly future: boolean; /** Anchor price for buy/sell arrows (bar low / bar high); absent for bottom-lane markers. */ readonly price?: number | undefined }

export interface Scene {
  readonly w: number;
  readonly h: number;
  readonly bars: readonly Bar[];          /* real provider candles (closed + forming) */
  readonly display: readonly Bar[];       /* what is drawn (Heikin Ashi when selected) */
  readonly formingIndex: number;
  readonly type: ChartType;
  readonly tfSec: number;
  readonly digits: number;
  readonly showVolume: boolean;
  readonly overlays: readonly { readonly inst: IndicatorInst; readonly out: IndOut }[];
  readonly subs: readonly { readonly inst: IndicatorInst; readonly out: IndOut }[];
  readonly smc: SmcResult | null;
  readonly layers: Readonly<Record<SmcLayer, boolean>>;
  readonly drawings: readonly Drawing[];
  readonly selected: string | null;
  readonly markers: readonly Marker[];
  readonly watermark: string;
  readonly message: { readonly title: string; readonly body: string; readonly tone: 'muted' | 'warn' | 'bad' } | null;
  readonly lastPrice: number | null;
  readonly lastPriceLive: boolean;
  /** Compare overlay: closes of another instrument aligned to this chart's candle index (null where it has no same-time candle). */
  readonly compare: { readonly label: string; readonly closes: Line } | null;
  /** Labelled horizontal price levels supplied by the host screen (e.g. paper scenario entry / stop / target). Display only. */
  readonly levels?: readonly PriceLevel[] | undefined;
  /** MA-crossover monitor lines aligned to closed bars (fast blue, slow white); absent/empty when unavailable. */
  readonly maFast?: readonly (number | null)[] | undefined;
  readonly maSlow?: readonly (number | null)[] | undefined;
}
export interface PriceLevel { readonly price: number; readonly label: string; readonly color: string; readonly dash?: boolean | undefined }

export const AXIS_W = 66;
export const AXIS_H = 22;
export const SUB_H = 84;
export const MAX_SUBS = 3;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const FONT = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const FONT_SANS = '11px Inter, system-ui, -apple-system, Segoe UI, sans-serif';

export function layoutOf(s: Pick<Scene, 'w' | 'h' | 'subs'>): { plot: Rect; subs: Rect[]; time: Rect; axisX: number } {
  const nSub = Math.min(MAX_SUBS, s.subs.length);
  const subH = s.h < 360 ? Math.max(54, Math.floor(s.h * 0.16)) : SUB_H;
  const mainH = Math.max(60, s.h - AXIS_H - nSub * subH);
  const plotW = Math.max(40, s.w - AXIS_W);
  const plot = { x: 0, y: 0, w: plotW, h: mainH };
  const subs: Rect[] = [];
  for (let i = 0; i < nSub; i++) subs.push({ x: 0, y: mainH + i * subH, w: plotW, h: subH });
  return { plot, subs, time: { x: 0, y: s.h - AXIS_H, w: plotW, h: AXIS_H }, axisX: plotW };
}

/* ---------------- coordinate mapping ---------------- */
export function xOf(vp: Viewport, plot: Rect, n: number, i: number): number { return plot.x + plot.w - (n - 1 - i + vp.right + 0.5) * vp.barW; }
export function indexAt(vp: Viewport, plot: Rect, n: number, x: number): number { return n - 1 + vp.right + 0.5 - (plot.x + plot.w - x) / vp.barW; }
export function yOf(vp: Viewport, plot: Rect, p: number): number { return plot.y + ((vp.pHi - p) / (vp.pHi - vp.pLo)) * plot.h; }
export function priceAt(vp: Viewport, plot: Rect, y: number): number { return vp.pHi - ((y - plot.y) / plot.h) * (vp.pHi - vp.pLo); }
export function visibleRange(vp: Viewport, plot: Rect, n: number): { i0: number; i1: number } {
  const i0 = Math.max(0, Math.floor(indexAt(vp, plot, n, plot.x)));
  const i1 = Math.min(n - 1, Math.ceil(indexAt(vp, plot, n, plot.x + plot.w)));
  return { i0, i1 };
}
/** Fractional bar index of a time (extrapolated with the timeframe length outside the data). */
export function indexOfTime(bars: readonly Bar[], tfSec: number, t: number): number {
  const n = bars.length;
  if (!n) return 0;
  const first = bars[0] as Bar, last = bars[n - 1] as Bar;
  if (t >= last.t) return n - 1 + (t - last.t) / tfSec;
  if (t <= first.t) return (t - first.t) / tfSec;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if ((bars[m] as Bar).t <= t) lo = m; else hi = m; }
  const a = bars[lo] as Bar, b = bars[hi] as Bar;
  return lo + (t - a.t) / Math.max(1, b.t - a.t);
}
export function timeOfIndex(bars: readonly Bar[], tfSec: number, i: number): number {
  const n = bars.length;
  if (!n) return 0;
  const r = Math.round(i);
  if (r >= 0 && r < n) return (bars[r] as Bar).t;
  if (r >= n) return (bars[n - 1] as Bar).t + (r - (n - 1)) * tfSec;
  return (bars[0] as Bar).t + r * tfSec;
}

export function fmtPrice(p: number, digits: number): string { return fin(p) ? p.toFixed(Math.max(0, Math.min(8, digits))) : 'N/A'; }

/** Automatic price range of the visible candles (and on-chart overlays), with padding. */
export function autoRange(s: Scene, vp: Viewport, plot: Rect): { lo: number; hi: number } | null {
  const n = s.display.length;
  if (!n) return null;
  const { i0, i1 } = visibleRange(vp, plot, n);
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) { const b = s.display[i] as Bar; if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h; }
  for (const o of s.overlays) {
    if (!o.inst.visible || o.out.unavailable || o.inst.kind === 'ICHI' || o.inst.kind === 'VPROFILE') continue;
    for (const line of Object.values(o.out.lines)) for (let i = i0; i <= i1; i++) { const v = line[i]; if (fin(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  }
  if (!fin(lo) || !fin(hi)) return null;
  if (hi === lo) { hi += Math.abs(hi) * 0.001 || 1; lo -= Math.abs(lo) * 0.001 || 1; }
  const pad = (hi - lo) * 0.08;
  return { lo: lo - pad, hi: hi + pad };
}

/* ---------------- time axis labels ---------------- */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function timeLabel(t: number, tfSec: number, full = false): string {
  const d = new Date(t * 1000);
  const hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
  const day = `${d.getDate()} ${MON[d.getMonth()]}`;
  if (full) return tfSec >= 86400 ? `${day} ${d.getFullYear()}` : `${day} ${d.getFullYear()} ${hh}:${mm}`;
  if (tfSec >= 2_000_000) return `${MON[d.getMonth()]} ${d.getFullYear()}`;
  if (tfSec >= 86400) return day;
  return d.getHours() === 0 && d.getMinutes() === 0 ? day : `${hh}:${mm}`;
}

/** Watch an element's size (ResizeObserver, or window resizes where it does not exist). */
export function observeSize(el: Element, fn: () => void): () => void {
  if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(fn); ro.observe(el); return () => ro.disconnect(); }
  window.addEventListener('resize', fn);
  return () => window.removeEventListener('resize', fn);
}

const TIME_STEPS: readonly number[] = [60, 300, 900, 1800, 3600, 7200, 10800, 14400, 21600, 43200, 86400, 172800, 604800];
/** Bucket key of a time for axis labels: fixed local-time steps up to a week, then calendar months / quarters / years. */
export function timeKeyFn(want: number): (t: number) => number {
  const step = TIME_STEPS.find(x => x >= want);
  if (step !== undefined) return (t: number) => Math.floor((t - new Date(t * 1000).getTimezoneOffset() * 60) / step);
  const months = want <= 31 * 86400 ? 1 : want <= 92 * 86400 ? 3 : want <= 184 * 86400 ? 6 : 12;
  return (t: number) => { const d = new Date(t * 1000); return Math.floor((d.getFullYear() * 12 + d.getMonth()) / months); };
}

/* ---------------- drawing helpers ---------------- */
function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
function hexA(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgba(${parseInt(m[1] as string, 16)},${parseInt(m[2] as string, 16)},${parseInt(m[3] as string, 16)},${a})`;
}
function polyline(ctx: CanvasRenderingContext2D, ln: Line, i0: number, i1: number, X: (i: number) => number, Y: (v: number) => number): void {
  ctx.beginPath();
  let pen = false;
  for (let i = i0; i <= i1; i++) {
    const v = ln[i];
    if (!fin(v)) { pen = false; continue; }
    const x = X(i), y = Y(v);
    if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
  }
  ctx.stroke();
}

/** Extend the segment (x1,y1)-(x2,y2) to the plot edges; `both` false = ray from point 1. */
function extendSeg(x1: number, y1: number, x2: number, y2: number, plot: Rect, both: boolean): [number, number, number, number] {
  const dx = x2 - x1, dy = y2 - y1;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return [x1, y1, x2, y2];
  const ts: number[] = [];
  const L = plot.x, R = plot.x + plot.w, T = plot.y, B = plot.y + plot.h;
  if (Math.abs(dx) > 1e-9) { ts.push((L - x1) / dx, (R - x1) / dx); }
  if (Math.abs(dy) > 1e-9) { ts.push((T - y1) / dy, (B - y1) / dy); }
  const inside = ts.filter(t => { const x = x1 + t * dx, y = y1 + t * dy; return x >= L - 1 && x <= R + 1 && y >= T - 1 && y <= B + 1; });
  const tMax = Math.max(1, ...inside), tMin = both ? Math.min(0, ...inside) : 0;
  return [x1 + tMin * dx, y1 + tMin * dy, x1 + tMax * dx, y1 + tMax * dy];
}

export interface Mapper { X(i: number): number; Y(p: number): number; Xt(t: number): number; plot: Rect }
export function mapper(s: Scene, vp: Viewport, plot: Rect): Mapper {
  const n = s.display.length;
  return { X: i => xOf(vp, plot, n, i), Y: p => yOf(vp, plot, p), Xt: t => xOf(vp, plot, n, indexOfTime(s.bars, s.tfSec, t)), plot };
}

/* ---------------- base layer ---------------- */
export function drawBase(ctx: CanvasRenderingContext2D, s: Scene, vp: Viewport): { renderMs: number } {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const L = layoutOf(s);
  const { plot } = L;
  ctx.save();
  ctx.fillStyle = PALETTE.bg; ctx.fillRect(0, 0, s.w, s.h);
  const n = s.display.length;
  const M = mapper(s, vp, plot);
  /* watermark */
  if (s.watermark) {
    ctx.fillStyle = 'rgba(244,246,250,0.035)'; ctx.font = `700 ${Math.max(18, Math.min(54, plot.w / 12))}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(s.watermark, plot.x + plot.w / 2, plot.y + plot.h / 2);
  }
  /* grid + price axis */
  ctx.font = FONT; ctx.textBaseline = 'middle';
  const span = vp.pHi - vp.pLo;
  if (n && span > 0 && fin(span)) {
    const raw = span / Math.max(2, plot.h / 48);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw) ?? raw;
    ctx.strokeStyle = 'rgba(26,33,48,0.9)'; ctx.lineWidth = 1;
    for (let p = Math.ceil(vp.pLo / step) * step; p <= vp.pHi; p += step) {
      const y = Math.round(M.Y(p)) + 0.5;
      line(ctx, plot.x, y, plot.x + plot.w, y);
      ctx.fillStyle = PALETTE.textDim; ctx.textAlign = 'left';
      ctx.fillText(fmtPrice(p, s.digits), L.axisX + 6, y);
    }
  }
  /* time grid + labels */
  if (n) {
    const { i0, i1 } = visibleRange(vp, plot, n);
    /* labels at round local-time boundaries (every 4 h, midnight, month…), at least ~80 px apart */
    const key = timeKeyFn(Math.max(1, Math.ceil(90 / vp.barW)) * s.tfSec);
    ctx.textAlign = 'center'; ctx.fillStyle = PALETTE.textDim;
    let lastX = -1e9, prev = i0 > 0 ? key((s.bars[i0 - 1] as Bar).t) : NaN;
    for (let i = Math.max(0, i0); i <= Math.min(n - 1, i1); i++) {
      const k = key((s.bars[i] as Bar).t);
      const cross = k !== prev; prev = k;
      if (!cross) continue;
      const x = Math.round(M.X(i)) + 0.5;
      if (x - lastX < 80) continue;
      lastX = x;
      ctx.strokeStyle = 'rgba(26,33,48,0.55)';
      line(ctx, x, plot.y, x, plot.y + plot.h);
      ctx.fillText(timeLabel((s.bars[i] as Bar).t, s.tfSec), x, L.time.y + AXIS_H / 2);
    }
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(plot.x, plot.y, plot.w, plot.h); ctx.clip();
  if (n) {
    const { i0, i1 } = visibleRange(vp, plot, n);
    drawSmcBehind(ctx, s, M, i0, i1);
    drawIchimokuCloud(ctx, s, M, i0, i1);
    if (s.showVolume) drawVolume(ctx, s, M, i0, i1);
    drawSeries(ctx, s, M, vp, i0, i1);
    drawCompare(ctx, s, M, i0, i1);
    drawOverlays(ctx, s, M, vp, i0, i1);
    drawSmcFront(ctx, s, M, i0, i1);
    drawDrawings(ctx, s, M, plot);
    if (s.levels && s.levels.length) drawLevels(ctx, s.levels, M, plot, s.digits);
    drawMarkers(ctx, s, M);
    /* last price line */
    if (fin(s.lastPrice)) {
      const y = Math.round(M.Y(s.lastPrice)) + 0.5;
      ctx.setLineDash([3, 3]); ctx.strokeStyle = s.lastPriceLive ? PALETTE.gold : PALETTE.neutral; ctx.lineWidth = 1;
      line(ctx, plot.x, y, plot.x + plot.w, y); ctx.setLineDash([]);
    }
  }
  ctx.restore();
  /* last price label on the axis */
  if (n && fin(s.lastPrice)) {
    const y = M.Y(s.lastPrice);
    if (y >= plot.y && y <= plot.y + plot.h) {
      ctx.fillStyle = s.lastPriceLive ? PALETTE.gold : PALETTE.neutral; ctx.fillRect(L.axisX, y - 9, AXIS_W, 18);
      ctx.fillStyle = PALETTE.bg; ctx.textAlign = 'left'; ctx.font = '600 ' + FONT; ctx.fillText(fmtPrice(s.lastPrice, s.digits), L.axisX + 5, y);
    }
  }
  /* sub panes */
  if (n) {
    const { i0, i1 } = visibleRange(vp, plot, n);
    L.subs.forEach((r, k) => { const sub = s.subs[k]; if (sub) drawSub(ctx, r, sub.inst, sub.out, s, vp, i0, i1, L.axisX); });
    if (s.subs.length > MAX_SUBS) { ctx.fillStyle = PALETTE.textDim; ctx.font = FONT_SANS; ctx.textAlign = 'right'; ctx.fillText(`+${s.subs.length - MAX_SUBS} more indicator panes (see bottom panel)`, plot.w - 6, plot.h - 8); }
  }
  /* separators */
  ctx.strokeStyle = PALETTE.border; ctx.lineWidth = 1;
  line(ctx, L.axisX + 0.5, 0, L.axisX + 0.5, s.h);
  line(ctx, 0, L.time.y + 0.5, s.w, L.time.y + 0.5);
  /* status message */
  if (s.message) {
    const m = s.message;
    const bw = Math.min(plot.w - 24, 460), bx = plot.x + (plot.w - bw) / 2, by = plot.y + Math.max(12, plot.h / 2 - 50);
    ctx.fillStyle = 'rgba(16,21,31,0.94)'; ctx.strokeStyle = m.tone === 'bad' ? PALETTE.bear : m.tone === 'warn' ? PALETTE.gold : PALETTE.border;
    ctx.fillRect(bx, by, bw, 92); ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, 91);
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = m.tone === 'bad' ? PALETTE.bear : m.tone === 'warn' ? PALETTE.gold : PALETTE.text; ctx.font = '700 12px Inter, system-ui, sans-serif';
    ctx.fillText(m.title, bx + 12, by + 10);
    ctx.fillStyle = PALETTE.textDim; ctx.font = FONT_SANS;
    wrap(ctx, m.body, bw - 24).slice(0, 4).forEach((ln, k) => ctx.fillText(ln, bx + 12, by + 30 + k * 14));
  }
  ctx.restore();
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { renderMs: t1 - t0 };
}

export function wrap(ctx: CanvasRenderingContext2D, text: string, w: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/)) {
    const next = cur ? cur + ' ' + word : word;
    if (ctx.measureText(next).width > w && cur) { out.push(cur); cur = word; } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

function drawVolume(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper, i0: number, i1: number): void {
  let max = 0;
  for (let i = i0; i <= i1; i++) { const v = (s.bars[i] as Bar).v; if (fin(v) && v > max) max = v; }
  if (!(max > 0)) return;
  const h = M.plot.h * 0.16, base = M.plot.y + M.plot.h;
  const w = Math.max(1, (M.X(1) - M.X(0)) * 0.7);
  for (let i = i0; i <= i1; i++) {
    const b = s.bars[i] as Bar;
    if (!fin(b.v)) continue;
    const bh = (b.v / max) * h;
    ctx.fillStyle = hexA(b.c >= b.o ? PALETTE.bull : PALETTE.bear, i === s.formingIndex ? 0.14 : 0.28);
    ctx.fillRect(M.X(i) - w / 2, base - bh, w, bh);
  }
}

function drawSeries(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper, vp: Viewport, i0: number, i1: number): void {
  const bw = vp.barW;
  const body = Math.max(1, Math.min(bw * 0.72, bw - 1));
  const d = s.display;
  if (s.type === 'line' || s.type === 'area' || s.type === 'baseline') {
    const closes: Line = d.map(b => b.c);
    if (s.type === 'area') {
      ctx.beginPath();
      ctx.moveTo(M.X(i0), M.plot.y + M.plot.h);
      for (let i = i0; i <= i1; i++) ctx.lineTo(M.X(i), M.Y((d[i] as Bar).c));
      ctx.lineTo(M.X(i1), M.plot.y + M.plot.h); ctx.closePath();
      const g = ctx.createLinearGradient(0, M.plot.y, 0, M.plot.y + M.plot.h);
      g.addColorStop(0, hexA(PALETTE.gold, 0.28)); g.addColorStop(1, hexA(PALETTE.gold, 0.02));
      ctx.fillStyle = g; ctx.fill();
    }
    if (s.type === 'baseline') {
      const base = (d[i0] as Bar).c, yb = M.Y(base);
      for (const [clipTop, color] of [[true, PALETTE.bull], [false, PALETTE.bear]] as const) {
        ctx.save(); ctx.beginPath();
        if (clipTop) ctx.rect(M.plot.x, M.plot.y, M.plot.w, yb - M.plot.y); else ctx.rect(M.plot.x, yb, M.plot.w, M.plot.y + M.plot.h - yb);
        ctx.clip();
        ctx.beginPath(); ctx.moveTo(M.X(i0), yb);
        for (let i = i0; i <= i1; i++) ctx.lineTo(M.X(i), M.Y((d[i] as Bar).c));
        ctx.lineTo(M.X(i1), yb); ctx.closePath(); ctx.fillStyle = hexA(color, 0.16); ctx.fill();
        ctx.strokeStyle = color; ctx.lineWidth = 1.6; polyline(ctx, closes, i0, i1, M.X, M.Y);
        ctx.restore();
      }
      ctx.setLineDash([4, 4]); ctx.strokeStyle = PALETTE.neutral; ctx.lineWidth = 1; line(ctx, M.plot.x, yb, M.plot.x + M.plot.w, yb); ctx.setLineDash([]);
    } else {
      ctx.strokeStyle = PALETTE.gold; ctx.lineWidth = 1.6; polyline(ctx, closes, i0, Math.min(i1, s.formingIndex >= 0 ? s.formingIndex - 1 : i1), M.X, M.Y);
      if (s.formingIndex >= 0 && s.formingIndex <= i1 && s.formingIndex > 0) { ctx.setLineDash([3, 3]); line(ctx, M.X(s.formingIndex - 1), M.Y((d[s.formingIndex - 1] as Bar).c), M.X(s.formingIndex), M.Y((d[s.formingIndex] as Bar).c)); ctx.setLineDash([]); }
    }
    return;
  }
  for (let i = i0; i <= i1; i++) {
    const b = d[i] as Bar;
    const x = M.X(i);
    const forming = i === s.formingIndex;
    const prevC = i > 0 ? (d[i - 1] as Bar).c : b.o;
    const up = s.type === 'hollow' ? b.c >= prevC : b.c >= b.o;
    const col = up ? PALETTE.bull : PALETTE.bear;
    ctx.globalAlpha = forming ? 0.6 : 1;
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
    const yo = M.Y(b.o), yc = M.Y(b.c), yh = M.Y(b.h), yl = M.Y(b.l);
    const cx = Math.round(x) + 0.5;
    if (s.type === 'ohlc') {
      ctx.lineWidth = Math.max(1, Math.min(2, bw / 6));
      line(ctx, cx, yh, cx, yl); line(ctx, cx - body / 2, yo, cx, yo); line(ctx, cx, yc, cx + body / 2, yc);
    } else {
      line(ctx, cx, yh, cx, Math.min(yo, yc)); line(ctx, cx, Math.max(yo, yc), cx, yl);
      const top = Math.min(yo, yc), h = Math.max(1, Math.abs(yc - yo));
      const hollow = s.type === 'hollow' && b.c >= b.o;
      if (hollow || forming) { ctx.fillStyle = PALETTE.bg; ctx.fillRect(x - body / 2, top, body, h); }
      if (!hollow && !forming) ctx.fillRect(x - body / 2, top, body, h);
      if (hollow || forming) { if (forming) ctx.setLineDash([2, 2]); ctx.strokeRect(Math.round(x - body / 2) + 0.5, Math.round(top) + 0.5, Math.max(1, Math.round(body) - 1), Math.max(1, Math.round(h) - 1)); ctx.setLineDash([]); }
    }
    ctx.globalAlpha = 1;
  }
}

/** Compare line: rescaled so both series start at the same point at the first visible candle they share; labelled with its own % change. */
function drawCompare(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper, i0: number, i1: number): void {
  const cmp = s.compare;
  if (!cmp) return;
  let k = -1;
  for (let i = i0; i <= i1; i++) if (fin(cmp.closes[i]) && s.bars[i]) { k = i; break; }
  if (k < 0) return;
  const base = cmp.closes[k] as number, scale = (s.bars[k] as Bar).c / base;
  const scaled: Line = cmp.closes.map(v => (fin(v) ? v * scale : null));
  ctx.strokeStyle = '#7FA7FF'; ctx.lineWidth = 1.4; ctx.setLineDash([5, 3]);
  polyline(ctx, scaled, i0, i1, M.X, M.Y); ctx.setLineDash([]);
  let lastI = -1;
  for (let i = i1; i >= i0; i--) if (fin(cmp.closes[i])) { lastI = i; break; }
  if (lastI >= 0) {
    const pct = (((cmp.closes[lastI] as number) - base) / base) * 100;
    ctx.fillStyle = '#7FA7FF'; ctx.font = '600 10px Inter, system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${cmp.label} ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`, M.X(lastI) - 4, M.Y(scaled[lastI] as number) - 3);
  }
}

function drawOverlays(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper, vp: Viewport, i0: number, i1: number): void {
  for (const { inst, out } of s.overlays) {
    if (!inst.visible || out.unavailable) continue;
    ctx.lineWidth = 1.3; ctx.strokeStyle = inst.color;
    switch (inst.kind) {
      case 'EMA': case 'SMA': case 'VWAP': for (const ln of Object.values(out.lines)) polyline(ctx, ln, i0, i1, M.X, M.Y); break;
      case 'BB': case 'KC': {
        const u = out.lines.upper ?? [], m = out.lines.mid ?? [], lo = out.lines.lower ?? [];
        ctx.beginPath(); let started = false;
        for (let i = i0; i <= i1; i++) { const v = u[i]; if (fin(v)) { if (started) ctx.lineTo(M.X(i), M.Y(v)); else { ctx.moveTo(M.X(i), M.Y(v)); started = true; } } }
        for (let i = i1; i >= i0; i--) { const v = lo[i]; if (fin(v) && started) ctx.lineTo(M.X(i), M.Y(v)); }
        if (started) { ctx.closePath(); ctx.fillStyle = hexA(inst.color, 0.06); ctx.fill(); }
        polyline(ctx, u, i0, i1, M.X, M.Y); polyline(ctx, lo, i0, i1, M.X, M.Y);
        ctx.setLineDash([4, 3]); polyline(ctx, m, i0, i1, M.X, M.Y); ctx.setLineDash([]);
        break;
      }
      case 'SAR': {
        const ln = out.lines.sar ?? [];
        ctx.fillStyle = inst.color;
        for (let i = i0; i <= i1; i++) { const v = ln[i]; if (fin(v)) { ctx.beginPath(); ctx.arc(M.X(i), M.Y(v), Math.max(1.2, Math.min(2.4, vp.barW / 5)), 0, Math.PI * 2); ctx.fill(); } }
        break;
      }
      case 'ICHI': {
        ctx.strokeStyle = '#5FC9E0'; polyline(ctx, out.lines.tenkan ?? [], i0, i1, M.X, M.Y);
        ctx.strokeStyle = '#F0616D'; polyline(ctx, out.lines.kijun ?? [], i0, i1, M.X, M.Y);
        ctx.strokeStyle = 'rgba(180,140,255,0.8)'; polyline(ctx, out.lines.lagging ?? [], i0, i1, M.X, M.Y);
        break;
      }
      case 'VPROFILE': {
        const prof = volumeProfile(s.bars, i0, i1, paramOf(inst, 'rows'));
        if (!prof) break;
        const max = Math.max(...prof.bins), rows = prof.bins.length, step = (prof.hi - prof.lo) / rows;
        const wMax = M.plot.w * 0.22;
        prof.bins.forEach((v, k) => {
          const y1 = M.Y(prof.lo + (k + 1) * step), y2 = M.Y(prof.lo + k * step);
          const w = max > 0 ? (v / max) * wMax : 0;
          ctx.fillStyle = hexA(Math.abs(prof.lo + (k + 0.5) * step - prof.poc) < step / 2 ? PALETTE.gold : PALETTE.neutral, 0.22);
          ctx.fillRect(M.plot.x + M.plot.w - w, y1 + 0.5, w, Math.max(1, y2 - y1 - 1));
        });
        break;
      }
      default: break;
    }
  }
  /* MA-crossover monitor: white slow line under the blue fast line. The lines
     are aligned to closed bars; the still-forming bar has no value yet. */
  if (s.maSlow && s.maSlow.length) { ctx.lineWidth = 1.2; ctx.strokeStyle = '#F4F6FA'; polyline(ctx, s.maSlow as Line, i0, i1, M.X, M.Y); }
  if (s.maFast && s.maFast.length) { ctx.lineWidth = 1.4; ctx.strokeStyle = '#4DA3FF'; polyline(ctx, s.maFast as Line, i0, i1, M.X, M.Y); }
}

function drawIchimokuCloud(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper, i0: number, i1: number): void {
  for (const { inst, out } of s.overlays) {
    if (inst.kind !== 'ICHI' || !inst.visible || out.unavailable) continue;
    const a = out.lines.spanA ?? [], b = out.lines.spanB ?? [];
    const end = Math.min(a.length - 1, i1 + (out.shift ?? 0));
    for (let i = Math.max(1, i0); i <= end; i++) {
      const a0 = a[i - 1], a1 = a[i], b0 = b[i - 1], b1 = b[i];
      if (!fin(a0) || !fin(a1) || !fin(b0) || !fin(b1)) continue;
      ctx.beginPath(); ctx.moveTo(M.X(i - 1), M.Y(a0)); ctx.lineTo(M.X(i), M.Y(a1)); ctx.lineTo(M.X(i), M.Y(b1)); ctx.lineTo(M.X(i - 1), M.Y(b0)); ctx.closePath();
      ctx.fillStyle = a1 >= b1 ? 'rgba(46,204,143,0.10)' : 'rgba(240,97,109,0.10)'; ctx.fill();
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(46,204,143,0.7)'; polyline(ctx, a, Math.max(0, i0), end, M.X, M.Y);
    ctx.strokeStyle = 'rgba(240,97,109,0.7)'; polyline(ctx, b, Math.max(0, i0), end, M.X, M.Y);
  }
}

function zone(ctx: CanvasRenderingContext2D, M: Mapper, t: number, top: number, bottom: number, color: string, alpha: number, label: string, dashed: boolean): void {
  const x1 = Math.max(M.plot.x, M.Xt(t)), x2 = M.plot.x + M.plot.w;
  const y1 = M.Y(top), y2 = M.Y(bottom);
  if (x1 >= x2) return;
  ctx.fillStyle = hexA(color, alpha); ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
  ctx.strokeStyle = hexA(color, 0.55); ctx.lineWidth = 1; if (dashed) ctx.setLineDash([4, 3]);
  ctx.strokeRect(x1 + 0.5, y1 + 0.5, x2 - x1 - 1, Math.max(1, y2 - y1 - 1)); ctx.setLineDash([]);
  ctx.fillStyle = hexA(color, 0.95); ctx.font = '600 10px Inter, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText(label, x1 + 4, y1 + 2);
}

function drawSmcBehind(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper, _i0: number, _i1: number): void {
  const r = s.smc;
  if (!r || !r.ok) return;
  if (s.layers.pd && r.pd) {
    const pd = r.pd, x1 = Math.max(M.plot.x, Math.min(M.Xt(pd.highT), M.Xt(pd.lowT))), x2 = M.plot.x + M.plot.w;
    ctx.fillStyle = 'rgba(240,97,109,0.05)'; ctx.fillRect(x1, M.Y(pd.high), x2 - x1, M.Y(pd.eq) - M.Y(pd.high));
    ctx.fillStyle = 'rgba(46,204,143,0.05)'; ctx.fillRect(x1, M.Y(pd.eq), x2 - x1, M.Y(pd.low) - M.Y(pd.eq));
    ctx.setLineDash([6, 4]); ctx.strokeStyle = 'rgba(224,180,92,0.6)'; line(ctx, x1, M.Y(pd.eq), x2, M.Y(pd.eq)); ctx.setLineDash([]);
    ctx.fillStyle = PALETTE.textDim; ctx.font = '10px Inter, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('Premium', x1 + 4, M.Y(pd.high) + 12); ctx.fillText('EQ 50%', x1 + 4, M.Y(pd.eq) - 2); ctx.fillText('Discount', x1 + 4, M.Y(pd.low) - 2);
  }
  if (s.layers.sd) for (const z of r.sd) zone(ctx, M, z.t, z.top, z.bottom, z.kind === 'DEMAND' ? '#3FA7FF' : '#FF9F5A', z.status === 'BROKEN' ? 0.03 : 0.08, `${z.kind === 'DEMAND' ? 'Demand' : 'Supply'} · ${z.status}`, z.status !== 'FRESH');
  /* invalidated blocks and spent gaps stay listed in the Liquidity tab; the chart shows the ones still in play */
  if (s.layers.ob) for (const o of r.obs) if (o.status !== 'INVALIDATED') zone(ctx, M, o.t, o.top, o.bottom, o.dir === 'BULLISH' ? PALETTE.bull : PALETTE.bear, 0.11, `${o.dir === 'BULLISH' ? 'Bull' : 'Bear'} OB · ${o.status.replace('_', ' ')}`, o.status !== 'ACTIVE');
  if (s.layers.fvg) for (const f of r.fvgs.filter(x => x.status !== 'FILLED' && x.relevance === 'CURRENT').slice(-6)) zone(ctx, M, f.t, f.top, f.bottom, f.dir === 'BULLISH' ? '#5FC9E0' : '#B58CFF', 0.09, `FVG ${f.filledPct}% filled`, f.status === 'PARTIAL');
}

function drawSmcFront(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper, _i0: number, _i1: number): void {
  const r = s.smc;
  if (!r || !r.ok) return;
  ctx.font = '600 10px Inter, system-ui, sans-serif'; ctx.textBaseline = 'bottom';
  const right = M.plot.x + M.plot.w;
  if (s.layers.liquidity || s.layers.eqhl) {
    for (const l of r.liquidity) {
      const eq = l.kind === 'EQH' || l.kind === 'EQL';
      if (eq ? !s.layers.eqhl : !s.layers.liquidity) continue;
      const x1 = Math.max(M.plot.x, M.Xt(l.t)), y = M.Y(l.price);
      const x2 = l.status === 'UNTAKEN' || l.statusT === null ? right : M.Xt(l.statusT);
      ctx.strokeStyle = l.side === 'BUY_SIDE' ? 'rgba(240,97,109,0.7)' : 'rgba(46,204,143,0.7)'; ctx.lineWidth = 1;
      ctx.setLineDash(l.status === 'UNTAKEN' ? [2, 3] : [1, 4]); line(ctx, x1, y, x2, y); ctx.setLineDash([]);
      ctx.fillStyle = ctx.strokeStyle; ctx.textAlign = 'right';
      ctx.fillText(`${eq ? l.kind : l.side === 'BUY_SIDE' ? 'BSL' : 'SSL'}${l.status === 'UNTAKEN' ? '' : ' · ' + l.status}`, Math.min(right - 4, x2 - 2), y - 1);
    }
  }
  if (s.layers.swings) {
    ctx.textAlign = 'center';
    for (const sw of r.swings.slice(-60)) {
      if (!sw.label) continue;
      const x = M.Xt(sw.t), y = M.Y(sw.price);
      ctx.fillStyle = sw.kind === 'HIGH' ? PALETTE.bear : PALETTE.bull;
      ctx.textBaseline = sw.kind === 'HIGH' ? 'bottom' : 'top';
      ctx.fillText(sw.label, x, sw.kind === 'HIGH' ? y - 3 : y + 3);
    }
  }
  for (const e of r.events) {
    if (e.type === 'BOS' ? !s.layers.bos : !s.layers.choch) continue;
    const x1 = M.Xt(e.swingT), x2 = M.Xt(e.t), y = M.Y(e.level);
    if (x2 < M.plot.x) continue;
    ctx.strokeStyle = e.dir === 'BULLISH' ? PALETTE.bull : PALETTE.bear; ctx.lineWidth = 1.2;
    ctx.setLineDash(e.status === 'PROVISIONAL' ? [3, 3] : e.type === 'CHOCH' ? [6, 3] : []);
    line(ctx, x1, y, x2, y); ctx.setLineDash([]);
    ctx.fillStyle = ctx.strokeStyle; ctx.textAlign = 'center'; ctx.textBaseline = e.dir === 'BULLISH' ? 'bottom' : 'top';
    ctx.fillText(e.type + (e.status === 'PROVISIONAL' ? '?' : ''), (x1 + x2) / 2, e.dir === 'BULLISH' ? y - 2 : y + 2);
  }
  if (s.layers.sweeps) {
    for (const w of r.sweeps) {
      const x = M.Xt(w.t), y = M.Y(w.extreme);
      ctx.fillStyle = w.side === 'BUY_SIDE' ? PALETTE.bear : PALETTE.bull;
      ctx.beginPath();
      if (w.side === 'BUY_SIDE') { ctx.moveTo(x, y - 4); ctx.lineTo(x - 4, y - 11); ctx.lineTo(x + 4, y - 11); } else { ctx.moveTo(x, y + 4); ctx.lineTo(x - 4, y + 11); ctx.lineTo(x + 4, y + 11); }
      ctx.closePath(); ctx.fill();
      ctx.textAlign = 'center'; ctx.textBaseline = w.side === 'BUY_SIDE' ? 'bottom' : 'top';
      ctx.fillText('sweep', x, w.side === 'BUY_SIDE' ? y - 12 : y + 12);
    }
  }
}

/* ---------------- host levels ---------------- */
function drawLevels(ctx: CanvasRenderingContext2D, levels: readonly PriceLevel[], M: Mapper, plot: Rect, digits: number): void {
  ctx.save();
  ctx.font = FONT_SANS; ctx.textBaseline = 'middle';
  for (const lv of levels.slice(0, 12)) {
    if (!fin(lv.price)) continue;
    const y = Math.round(M.Y(lv.price)) + 0.5;
    if (y < plot.y || y > plot.y + plot.h) continue;
    ctx.strokeStyle = lv.color; ctx.lineWidth = 1.2; ctx.setLineDash(lv.dash ? [6, 4] : []);
    line(ctx, plot.x, y, plot.x + plot.w, y); ctx.setLineDash([]);
    const text = `${lv.label} ${fmtPrice(lv.price, digits)}`.slice(0, 48);
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = 'rgba(10,14,22,0.88)'; ctx.fillRect(plot.x + plot.w - w - 4, y - 8, w, 16);
    ctx.strokeStyle = lv.color; ctx.strokeRect(plot.x + plot.w - w - 4 + 0.5, y - 7.5, w - 1, 15);
    ctx.fillStyle = lv.color; ctx.textAlign = 'left'; ctx.fillText(text, plot.x + plot.w - w + 1, y);
  }
  ctx.restore();
}

/* ---------------- drawings ---------------- */
export function drawingPixels(d: Drawing, M: Mapper): { x: number; y: number }[] { return d.pts.map(p => ({ x: M.Xt(p.t), y: M.Y(p.p) })); }

function drawOne(ctx: CanvasRenderingContext2D, d: Drawing, M: Mapper, plot: Rect, selected: boolean, digits: number): void {
  const px = drawingPixels(d, M);
  const a = px[0], b = px[1], c = px[2];
  ctx.strokeStyle = d.color; ctx.fillStyle = d.color; ctx.lineWidth = d.width;
  ctx.font = '600 11px Inter, system-ui, sans-serif'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
  const L = plot.x, R = plot.x + plot.w;
  switch (d.kind) {
    case 'trend': if (a && b) line(ctx, a.x, a.y, b.x, b.y); break;
    case 'ray': if (a && b) { const e = extendSeg(a.x, a.y, b.x, b.y, plot, false); line(ctx, e[0], e[1], e[2], e[3]); } break;
    case 'extended': if (a && b) { const e = extendSeg(a.x, a.y, b.x, b.y, plot, true); line(ctx, e[0], e[1], e[2], e[3]); } break;
    case 'hline': if (a) { line(ctx, L, a.y, R, a.y); ctx.textAlign = 'right'; ctx.fillText(fmtPrice((d.pts[0] as Pt).p, digits) + (d.text ? '  ' + d.text : ''), R - 4, a.y - 2); } break;
    case 'vline': if (a) line(ctx, a.x, plot.y, a.x, plot.y + plot.h); break;
    case 'rect': if (a && b) { ctx.fillStyle = hexA(d.color, 0.12); ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); } break;
    case 'circle': if (a && b) { ctx.beginPath(); ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2); ctx.fillStyle = hexA(d.color, 0.1); ctx.fill(); ctx.stroke(); } break;
    case 'arrow': if (a && b) {
      line(ctx, a.x, a.y, b.x, b.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x), hl = 9 + d.width * 2;
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - hl * Math.cos(ang - 0.4), b.y - hl * Math.sin(ang - 0.4)); ctx.lineTo(b.x - hl * Math.cos(ang + 0.4), b.y - hl * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fillStyle = d.color; ctx.fill();
    } break;
    case 'text': if (a) { ctx.font = '600 12px Inter, system-ui, sans-serif'; ctx.fillText(d.text || 'Text', a.x, a.y); } break;
    case 'structure': case 'liquidity': if (a) {
      const label = d.text || (d.kind === 'structure' ? 'BOS' : 'BSL');
      ctx.setLineDash([4, 3]); line(ctx, a.x, a.y, Math.min(R, a.x + 90), a.y); ctx.setLineDash([]);
      const w = ctx.measureText(label).width + 8;
      ctx.fillStyle = hexA(d.color, 0.2); ctx.fillRect(a.x, a.y - 16, w, 14); ctx.fillStyle = d.color; ctx.fillText(label, a.x + 4, a.y - 3);
    } break;
    case 'fibRetracement': case 'fibExtension': if (a && b) {
      const p0 = (d.pts[0] as Pt).p, p1 = (d.pts[1] as Pt).p;
      const levels = d.kind === 'fibRetracement' ? FIB_RETRACE : FIB_EXTEND;
      const origin = d.kind === 'fibExtension' && d.pts[2] ? (d.pts[2] as Pt).p : p1;
      const x1 = Math.min(a.x, b.x, c?.x ?? a.x), x2 = R;
      ctx.lineWidth = 1;
      for (const lv of levels) {
        const p = d.kind === 'fibRetracement' ? p1 + (p0 - p1) * lv : origin + (p1 - p0) * lv;
        const y = M.Y(p);
        ctx.globalAlpha = lv === 0 || lv === 1 ? 1 : 0.75; line(ctx, x1, y, x2, y); ctx.globalAlpha = 1;
        ctx.fillText(`${lv} · ${fmtPrice(p, digits)}`, x1 + 4, y - 2);
      }
      ctx.setLineDash([3, 3]); line(ctx, a.x, a.y, b.x, b.y); if (c) line(ctx, b.x, b.y, c.x, c.y); ctx.setLineDash([]);
    } break;
    case 'fibFan': if (a && b) {
      ctx.lineWidth = 1;
      for (const lv of [...FIB_FAN, 1]) {
        const ty = b.y + (a.y - b.y) * (1 - lv);
        const e = extendSeg(a.x, a.y, b.x, ty, plot, false);
        line(ctx, e[0], e[1], e[2], e[3]);
        ctx.fillText(String(lv), b.x + 4, ty - 2);
      }
    } break;
    case 'fibChannel': if (a && b && c) {
      const dx = 0, dy = c.y - a.y;
      ctx.lineWidth = 1;
      for (const lv of FIB_CHANNEL) {
        const e = extendSeg(a.x + dx * lv, a.y + dy * lv, b.x + dx * lv, b.y + dy * lv, plot, false);
        line(ctx, e[0], e[1], e[2], e[3]);
        ctx.fillText(String(lv), a.x + 4, a.y + dy * lv - 2);
      }
    } break;
  }
  if (selected) {
    ctx.fillStyle = PALETTE.bg; ctx.strokeStyle = d.locked ? PALETTE.neutral : PALETTE.gold; ctx.lineWidth = 1.5;
    for (const p of px) { ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  }
}

function drawDrawings(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper, plot: Rect): void {
  for (const d of s.drawings) if (!d.hidden) drawOne(ctx, d, M, plot, d.id === s.selected, s.digits);
}
export function drawDraft(ctx: CanvasRenderingContext2D, s: Scene, vp: Viewport, d: Drawing): void {
  const L = layoutOf(s);
  ctx.save(); ctx.beginPath(); ctx.rect(L.plot.x, L.plot.y, L.plot.w, L.plot.h); ctx.clip();
  ctx.globalAlpha = 0.85; drawOne(ctx, d, mapper(s, vp, L.plot), L.plot, true, s.digits); ctx.restore();
}

/** Hit test drawings: returns the drawing id and, when on an anchor, the point index. */
export function hitDrawing(s: Scene, vp: Viewport, x: number, y: number): { id: string; point: number | null } | null {
  const L = layoutOf(s), M = mapper(s, vp, L.plot);
  for (let k = s.drawings.length - 1; k >= 0; k--) {
    const d = s.drawings[k] as Drawing;
    if (d.hidden) continue;
    const px = drawingPixels(d, M);
    const pi = px.findIndex(p => Math.hypot(p.x - x, p.y - y) <= 7);
    if (pi >= 0) return { id: d.id, point: pi };
    const a = px[0], b = px[1], c = px[2];
    const T = 6;
    let hit = false;
    switch (d.kind) {
      case 'trend': case 'arrow': hit = !!(a && b) && distSeg(x, y, a.x, a.y, b.x, b.y) <= T; break;
      case 'ray': if (a && b) { const e = extendSeg(a.x, a.y, b.x, b.y, L.plot, false); hit = distSeg(x, y, e[0], e[1], e[2], e[3]) <= T; } break;
      case 'extended': if (a && b) { const e = extendSeg(a.x, a.y, b.x, b.y, L.plot, true); hit = distSeg(x, y, e[0], e[1], e[2], e[3]) <= T; } break;
      case 'hline': hit = !!a && Math.abs(y - a.y) <= T; break;
      case 'vline': hit = !!a && Math.abs(x - a.x) <= T; break;
      case 'rect': case 'circle': case 'fibRetracement': case 'fibExtension': case 'fibFan':
        if (a && b) { const x1 = Math.min(a.x, b.x, c?.x ?? a.x) - T, x2 = (d.kind.startsWith('fib') && d.kind !== 'fibFan') ? L.plot.x + L.plot.w : Math.max(a.x, b.x) + T, y1 = Math.min(a.y, b.y, c?.y ?? a.y) - T, y2 = Math.max(a.y, b.y, c?.y ?? a.y) + T; hit = x >= x1 && x <= x2 && y >= y1 && y <= y2; }
        break;
      case 'fibChannel': if (a && b && c) { hit = distSeg(x, y, a.x, a.y, b.x, b.y) <= T || distSeg(x, y, a.x, c.y, b.x, b.y + (c.y - a.y)) <= T; } break;
      case 'text': case 'structure': case 'liquidity': hit = !!a && x >= a.x - 4 && x <= a.x + 100 && y >= a.y - 18 && y <= a.y + 4; break;
    }
    if (hit) return { id: d.id, point: null };
  }
  return null;
}

/* ---------------- markers (alerts, news) ---------------- */
export function markerRects(s: Scene, vp: Viewport): { m: Marker; x: number; y: number; r: number }[] {
  const L = layoutOf(s), M = mapper(s, vp, L.plot);
  const out: { m: Marker; x: number; y: number; r: number }[] = [];
  const lanes = new Map<number, number>();
  for (const m of s.markers) {
    const x = M.Xt(m.t);
    if (x < L.plot.x || x > L.plot.x + L.plot.w) continue;
    const bucket = Math.round(x / 10);
    const lane = lanes.get(bucket) ?? 0; lanes.set(bucket, lane + 1);
    const anchored = (m.kind === 'buy' || m.kind === 'sell') && typeof m.price === 'number' && Number.isFinite(m.price);
    const yRaw = anchored ? M.Y(m.price as number) + (m.kind === 'buy' ? 12 : -12) : L.plot.y + L.plot.h - 10 - lane * 14;
    const y = Math.min(Math.max(yRaw, L.plot.y + 8), L.plot.y + L.plot.h - 8);
    out.push({ m, x, y, r: 6 });
  }
  return out;
}
function drawMarkers(ctx: CanvasRenderingContext2D, s: Scene, M: Mapper): void {
  if (!s.markers.length) return;
  const vpFake = null; void vpFake;
  for (const r of markerRectsFromMapper(s, M)) {
    ctx.fillStyle = r.m.color; ctx.strokeStyle = PALETTE.bg; ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (r.m.kind === 'news') { ctx.moveTo(r.x, r.y - r.r); ctx.lineTo(r.x + r.r, r.y); ctx.lineTo(r.x, r.y + r.r); ctx.lineTo(r.x - r.r, r.y); ctx.closePath(); }
    else if (r.m.kind === 'buy') { ctx.moveTo(r.x, r.y - r.r); ctx.lineTo(r.x - r.r, r.y + r.r); ctx.lineTo(r.x + r.r, r.y + r.r); ctx.closePath(); }
    else if (r.m.kind === 'sell') { ctx.moveTo(r.x, r.y + r.r); ctx.lineTo(r.x - r.r, r.y - r.r); ctx.lineTo(r.x + r.r, r.y - r.r); ctx.closePath(); }
    else if (r.m.kind === 'crossUp') { const q = r.r - 2; ctx.moveTo(r.x, r.y - q); ctx.lineTo(r.x - q, r.y + q); ctx.lineTo(r.x + q, r.y + q); ctx.closePath(); }
    else if (r.m.kind === 'crossDown') { const q = r.r - 2; ctx.moveTo(r.x, r.y + q); ctx.lineTo(r.x - q, r.y - q); ctx.lineTo(r.x + q, r.y - q); ctx.closePath(); }
    else ctx.arc(r.x, r.y, r.r - 1, 0, Math.PI * 2);
    ctx.globalAlpha = r.m.future ? 0.55 : 1; ctx.fill(); ctx.stroke(); ctx.globalAlpha = 1;
    const letter = r.m.kind === 'news' ? 'N' : r.m.kind === 'buy' ? 'B' : r.m.kind === 'sell' ? 'S' : r.m.kind === 'alert' ? 'A' : null;
    if (letter !== null) { ctx.fillStyle = PALETTE.bg; ctx.font = '700 8px Inter, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(letter, r.x, r.y + 0.5); }
  }
}
function markerRectsFromMapper(s: Scene, M: Mapper): { m: Marker; x: number; y: number; r: number }[] {
  const out: { m: Marker; x: number; y: number; r: number }[] = [];
  const lanes = new Map<number, number>();
  for (const m of s.markers) {
    const x = M.Xt(m.t);
    if (x < M.plot.x || x > M.plot.x + M.plot.w) continue;
    const bucket = Math.round(x / 10);
    const lane = lanes.get(bucket) ?? 0; lanes.set(bucket, lane + 1);
    const anchored = (m.kind === 'buy' || m.kind === 'sell') && typeof m.price === 'number' && Number.isFinite(m.price);
    const yRaw = anchored ? M.Y(m.price as number) + (m.kind === 'buy' ? 12 : -12) : M.plot.y + M.plot.h - 10 - lane * 14;
    const y = Math.min(Math.max(yRaw, M.plot.y + 8), M.plot.y + M.plot.h - 8);
    out.push({ m, x, y, r: 6 });
  }
  return out;
}

/* ---------------- sub panes ---------------- */
export function subRange(inst: IndicatorInst, out: IndOut, i0: number, i1: number): { lo: number; hi: number } | null {
  if (inst.kind === 'RSI' || inst.kind === 'STOCH') return { lo: 0, hi: 100 };
  let lo = Infinity, hi = -Infinity;
  for (const [k, ln] of Object.entries(out.lines)) {
    if (inst.kind === 'VOL' && k === 'sma') continue;
    for (let i = i0; i <= i1; i++) { const v = ln[i]; if (fin(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  }
  for (const l of IND_DEFS[inst.kind].levels ?? []) { if (l < lo) lo = l; if (l > hi) hi = l; }
  if (inst.kind === 'VOL' || inst.kind === 'ATR' || inst.kind === 'ADR') lo = Math.min(lo, 0);
  if (!fin(lo) || !fin(hi)) return null;
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.08;
  return { lo: lo - pad, hi: hi + pad };
}

export function drawSub(ctx: CanvasRenderingContext2D, r: Rect, inst: IndicatorInst, out: IndOut, s: Pick<Scene, 'display' | 'bars' | 'formingIndex' | 'digits'>, vp: Viewport, i0: number, i1: number, axisX: number): void {
  ctx.save();
  ctx.fillStyle = PALETTE.bg; ctx.fillRect(r.x, r.y, r.w + AXIS_W, r.h);
  ctx.strokeStyle = PALETTE.border; ctx.lineWidth = 1; line(ctx, r.x, r.y + 0.5, r.x + r.w + AXIS_W, r.y + 0.5);
  ctx.font = FONT_SANS; ctx.textBaseline = 'top'; ctx.textAlign = 'left'; ctx.fillStyle = PALETTE.textDim;
  const n = s.display.length;
  const label = indLabel(inst);
  if (out.unavailable) {
    ctx.fillText(label + ' — ' + out.unavailable, r.x + 6, r.y + 6);
    ctx.restore();
    return;
  }
  const range = subRange(inst, out, i0, i1);
  if (!range) { ctx.fillText(label + ' — N/A (not enough candles)', r.x + 6, r.y + 6); ctx.restore(); return; }
  const Y = (v: number) => r.y + 4 + ((range.hi - v) / (range.hi - range.lo)) * (r.h - 8);
  const X = (i: number) => xOf(vp, { x: r.x, y: r.y, w: r.w, h: r.h }, n, i);
  ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y + 1, r.w, r.h - 1); ctx.clip();
  for (const l of IND_DEFS[inst.kind].levels ?? []) { ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(139,149,167,0.35)'; line(ctx, r.x, Y(l), r.x + r.w, Y(l)); ctx.setLineDash([]); }
  const bw = Math.max(1, vp.barW * 0.7);
  if (inst.kind === 'MACD') {
    const h = out.lines.hist ?? [];
    for (let i = i0; i <= i1; i++) { const v = h[i]; if (!fin(v)) continue; ctx.fillStyle = hexA(v >= 0 ? PALETTE.bull : PALETTE.bear, 0.55); const y0 = Y(0), y1 = Y(v); ctx.fillRect(X(i) - bw / 2, Math.min(y0, y1), bw, Math.abs(y1 - y0)); }
    ctx.lineWidth = 1.2; ctx.strokeStyle = inst.color; polyline(ctx, out.lines.macd ?? [], i0, i1, X, Y);
    ctx.strokeStyle = PALETTE.gold; polyline(ctx, out.lines.signal ?? [], i0, i1, X, Y);
  } else if (inst.kind === 'VOL') {
    const v = out.lines.vol ?? [];
    for (let i = i0; i <= i1; i++) { const x = v[i]; const b = s.bars[i]; if (!fin(x) || !b) continue; ctx.fillStyle = hexA(b.c >= b.o ? PALETTE.bull : PALETTE.bear, i === s.formingIndex ? 0.3 : 0.55); ctx.fillRect(X(i) - bw / 2, Y(x), bw, Y(0) - Y(x)); }
    ctx.lineWidth = 1.2; ctx.strokeStyle = PALETTE.gold; polyline(ctx, out.lines.sma ?? [], i0, i1, X, Y);
  } else if (inst.kind === 'ADX') {
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = inst.color; polyline(ctx, out.lines.adx ?? [], i0, i1, X, Y);
    ctx.strokeStyle = PALETTE.bull; polyline(ctx, out.lines.plus ?? [], i0, i1, X, Y);
    ctx.strokeStyle = PALETTE.bear; polyline(ctx, out.lines.minus ?? [], i0, i1, X, Y);
  } else if (inst.kind === 'STOCH') {
    ctx.lineWidth = 1.2; ctx.strokeStyle = inst.color; polyline(ctx, out.lines.k ?? [], i0, i1, X, Y);
    ctx.strokeStyle = '#5FC9E0'; polyline(ctx, out.lines.d ?? [], i0, i1, X, Y);
  } else {
    ctx.lineWidth = 1.3; ctx.strokeStyle = inst.color;
    for (const ln of Object.values(out.lines)) polyline(ctx, ln, i0, i1, X, Y);
  }
  ctx.restore();
  /* labels: name + last visible values */
  const vals = Object.entries(out.lines).map(([k, ln]) => { let v: number | null = null; for (let i = Math.min(i1, ln.length - 1); i >= i0; i--) { const x = ln[i]; if (fin(x)) { v = x; break; } } return `${k} ${v === null ? 'N/A' : Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(Math.min(6, s.digits + 1))}`; });
  ctx.fillStyle = PALETTE.textDim; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText(`${label}   ${vals.join('  ')}`, r.x + 6, r.y + 4);
  ctx.textBaseline = 'middle';
  ctx.fillText(Math.abs(range.hi) >= 1000 ? range.hi.toFixed(0) : range.hi.toFixed(2), axisX + 6, r.y + 10);
  ctx.fillText(Math.abs(range.lo) >= 1000 ? range.lo.toFixed(0) : range.lo.toFixed(2), axisX + 6, r.y + r.h - 8);
  ctx.restore();
}

/* ---------------- overlay layer (crosshair) ---------------- */
export interface Cross { x: number; y: number; inPlot: boolean }
export function drawCrosshair(ctx: CanvasRenderingContext2D, s: Scene, vp: Viewport, cross: Cross | null, syncT: number | null): number | null {
  ctx.clearRect(0, 0, s.w, s.h);
  const L = layoutOf(s);
  const n = s.display.length;
  if (!n) return null;
  let hoverI: number | null = null;
  let x: number | null = null;
  if (cross) { hoverI = Math.max(0, Math.min(n - 1, Math.round(indexAt(vp, L.plot, n, cross.x)))); x = xOf(vp, L.plot, n, hoverI); }
  else if (syncT !== null) { const fi = indexOfTime(s.bars, s.tfSec, syncT); hoverI = Math.max(0, Math.min(n - 1, Math.floor(fi + 1e-6))); x = xOf(vp, L.plot, n, fi); }
  if (x === null) return null;
  ctx.save();
  ctx.strokeStyle = 'rgba(244,246,250,0.35)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
  line(ctx, Math.round(x) + 0.5, 0, Math.round(x) + 0.5, L.time.y);
  if (cross && cross.inPlot) line(ctx, 0, Math.round(cross.y) + 0.5, L.axisX, Math.round(cross.y) + 0.5);
  ctx.setLineDash([]);
  ctx.font = FONT; ctx.textBaseline = 'middle';
  if (cross && cross.inPlot && cross.y <= L.plot.y + L.plot.h) {
    const p = priceAt(vp, L.plot, cross.y);
    ctx.fillStyle = PALETTE.raised; ctx.fillRect(L.axisX, cross.y - 9, AXIS_W, 18);
    ctx.fillStyle = PALETTE.text; ctx.textAlign = 'left'; ctx.fillText(fmtPrice(p, s.digits), L.axisX + 5, cross.y);
  }
  if (hoverI !== null) {
    const label = timeLabel((s.bars[hoverI] as Bar).t, s.tfSec, true);
    ctx.font = FONT; const tw = ctx.measureText(label).width + 12;
    ctx.fillStyle = PALETTE.raised; ctx.fillRect(Math.max(0, Math.min(L.axisX - tw, x - tw / 2)), L.time.y + 2, tw, AXIS_H - 4);
    ctx.fillStyle = PALETTE.text; ctx.textAlign = 'center'; ctx.fillText(label, Math.max(tw / 2, Math.min(L.axisX - tw / 2, x)), L.time.y + AXIS_H / 2);
  }
  ctx.restore();
  return hoverI;
}

/** Fit view: all of the last `bars` candles with a small right margin. */
export function fitViewport(n: number, plotW: number, want = 160): Viewport {
  const show = Math.max(20, Math.min(n || want, want));
  return { barW: Math.max(2, Math.min(40, plotW / (show + 4))), right: 3, auto: true, pLo: 0, pHi: 1 };
}
export function clampViewport(vp: Viewport, n: number, plotW: number): Viewport {
  const barW = Math.max(1.2, Math.min(60, vp.barW));
  const visible = plotW / barW;
  const right = Math.max(-(n - Math.min(10, n)) , Math.min(visible - 5, vp.right));
  return { ...vp, barW, right };
}

export { DRAW_POINTS };
