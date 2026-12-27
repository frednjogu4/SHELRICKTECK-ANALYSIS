/*
 * Main chart: closed candles from the app's candle history (the same bars the
 * analyzer used), indicator values computed with the analyzer's formulas,
 * the analyzer's support / resistance, a swing trendline and, when the engine
 * has a current BUY / SELL reading, its entry / stop / target levels.
 *
 * The forming candle is never drawn from ticks: the newest bar is the last
 * closed one, and the live price is a separate dashed line with its tick time.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react';
import type { ChartBar, ChartTf, Reading, TfAnalysis } from '../types.ts';
import { CHART_TIMEFRAMES } from '../types.ts';
import type { ChartIndicators, ChartState } from '../store.ts';
import { trendline } from '../indicators.ts';
import { fmtPrice } from '../model.ts';
import { eatClock, eatDate } from '../sessions.ts';
import { Empty, Skeleton } from './ui.tsx';

const C = { bull: '#2ECC8F', bear: '#F0616D', grid: '#1A2130', text: '#8B95A7', gold: '#E0B45C', e9: '#4DA3FF', e21: '#F4F6FA', e20: '#E0B45C', e50: '#5BA8F5', e200: '#B58CF0', bb: '#5F6B80', live: '#FFFFFF' };
const MIN_VISIBLE = 20;

export interface ChartLevels { readonly entry: number | null; readonly stopLoss: number | null; readonly tp1: number | null; readonly tp2: number | null; readonly tp3: number | null; readonly side: 'BUY' | 'SELL' }

interface Props {
  readonly chart: ChartState;
  readonly digits: number;
  readonly indicators: ChartIndicators;
  readonly levels: ChartLevels | null;
  readonly livePrice: number | null;
  readonly liveAt: number;
  readonly onTf: (tf: ChartTf) => void;
  readonly onToggle: (patch: Partial<ChartIndicators>) => void;
}

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(900);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => { const n = Math.round(el.getBoundingClientRect().width); if (n > 0) setW(n); };
    measure();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', measure); return () => window.removeEventListener('resize', measure); }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const TOGGLES: readonly { key: keyof ChartIndicators; label: string }[] = [
  { key: 'ema9', label: 'EMA 9 (fast)' }, { key: 'ema21', label: 'EMA 21 (slow)' },
  { key: 'ema20', label: 'EMA 20' }, { key: 'ema50', label: 'EMA 50' }, { key: 'ema200', label: 'EMA 200' }, { key: 'bb', label: 'Bollinger' },
  { key: 'levels', label: 'S/R' }, { key: 'trendline', label: 'Trendline' }, { key: 'signal', label: 'Entry/SL/TP' },
  { key: 'volume', label: 'Volume' }, { key: 'rsi', label: 'RSI' }, { key: 'macd', label: 'MACD' }, { key: 'atr', label: 'ATR' }
];

export function Chart({ chart, digits, indicators, levels, livePrice, liveAt, onTf, onToggle }: Props) {
  const [wrapRef, width] = useWidth();
  const bars = chart.bars;
  const [view, setView] = useState<{ count: number; end: number }>({ count: 90, end: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef<{ x: number; end: number } | null>(null);
  /* A new symbol / timeframe resets zoom and pan. */
  useEffect(() => { setView({ count: 90, end: 0 }); setHover(null); }, [chart.symbol, chart.tf]);

  const n = bars.length;
  const count = Math.max(Math.min(MIN_VISIBLE, n), Math.min(view.count, n));
  const end = Math.max(0, Math.min(view.end, Math.max(0, n - count)));
  const from = Math.max(0, n - end - count);
  const vis = useMemo(() => bars.slice(from, from + count), [bars, from, count]);

  const zoom = useCallback((f: number) => setView(v => ({ ...v, count: Math.round(Math.max(MIN_VISIBLE, Math.min(Math.max(MIN_VISIBLE, n), v.count * f))) })), [n]);
  const pan = useCallback((d: number) => setView(v => ({ ...v, end: Math.max(0, Math.min(Math.max(0, n - v.count), v.end + d)) })), [n]);
  const reset = useCallback(() => setView({ count: 90, end: 0 }), []);

  const W = Math.max(320, width);
  const padR = 64, padL = 6;
  const plotW = W - padR - padL;
  const hasVol = vis.some(b => typeof b.v === 'number' && b.v > 0);
  const subPanes = (['rsi', 'macd', 'atr'] as const).filter(k => indicators[k]);
  const mainH = W < 600 ? 230 : 320;
  const subH = W < 600 ? 62 : 78;
  const H = mainH + subPanes.length * subH + 22;
  const step = plotW / Math.max(1, vis.length);
  const xAt = (i: number) => padL + i * step + step / 2;

  /* Price scale: candles, plus every overlay that is switched on and visible. */
  const scale = useMemo(() => {
    const ys: number[] = [];
    for (const b of vis) {
      ys.push(b.h, b.l);
      if (indicators.bb && typeof b.bbUpper === 'number' && typeof b.bbLower === 'number') ys.push(b.bbUpper, b.bbLower);
    }
    if (!ys.length) return { lo: 0, hi: 1 };
    let lo = Math.min(...ys), hi = Math.max(...ys);
    const pad = (hi - lo) * 0.06 || hi * 0.001 || 1;
    lo -= pad; hi += pad;
    return { lo, hi };
  }, [vis, indicators.bb]);
  const yAt = (p: number) => 8 + (1 - (p - scale.lo) / (scale.hi - scale.lo)) * (mainH - 16);
  /* Overlays outside the price scale (a far-away EMA 200) are clipped to the price pane, never drawn over the sub-panes. */
  const clipId = 'mccClip' + useId().replace(/[^A-Za-z0-9_-]/g, '');
  const inRange = (p: number | null | undefined): p is number => typeof p === 'number' && Number.isFinite(p) && p >= scale.lo && p <= scale.hi;

  const line = (key: keyof ChartBar, top: number, h: number, lo: number, hi: number) => {
    let d = '';
    vis.forEach((b, i) => {
      const v = b[key];
      if (typeof v !== 'number' || !Number.isFinite(v)) return;
      const y = top + (1 - (v - lo) / (hi - lo || 1)) * h;
      d += (d ? 'L' : 'M') + xAt(i).toFixed(1) + ' ' + y.toFixed(1);
    });
    return d;
  };
  const priceLine = (key: keyof ChartBar) => line(key, 8, mainH - 16, scale.lo, scale.hi);

  const tl = useMemo(() => {
    if (!indicators.trendline || vis.length < 10 || !chart.analysis) return null;
    const dir = chart.analysis.trend === 'UPTREND' ? 'up' : chart.analysis.trend === 'DOWNTREND' ? 'down' : null;
    return dir ? { dir, seg: trendline(vis, dir) } : null;
  }, [indicators.trendline, vis, chart.analysis]);

  const onWheel = (e: WheelEvent<SVGSVGElement>) => { if (!e.ctrlKey && !e.shiftKey && Math.abs(e.deltaY) < 1) return; e.preventDefault(); zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15); };
  const onDown = (e: PointerEvent<SVGSVGElement>) => { drag.current = { x: e.clientX, end }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const scaleX = rect.width ? W / rect.width : 1;
    const x = (e.clientX - rect.left) * scaleX;
    const i = Math.floor((x - padL) / step);
    setHover(i >= 0 && i < vis.length ? i : null);
    if (drag.current) {
      const dBars = Math.round(((e.clientX - drag.current.x) * scaleX) / step);
      const next = Math.max(0, Math.min(Math.max(0, n - count), drag.current.end + dBars));
      if (next !== end) setView(v => ({ ...v, end: next }));
    }
  };
  const onUp = () => { drag.current = null; };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === '+' || e.key === '=') { zoom(1 / 1.25); e.preventDefault(); }
    else if (e.key === '-') { zoom(1.25); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { pan(5); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { pan(-5); e.preventDefault(); }
    else if (e.key === 'Home') { reset(); e.preventDefault(); }
  };

  const a: TfAnalysis | null = chart.analysis;
  const last = vis.length ? vis[vis.length - 1] as ChartBar : null;
  const hb = hover !== null ? vis[hover] ?? null : null;
  const shown = hb ?? last;
  const ticks = useMemo(() => { const out: number[] = []; const k = 5; for (let i = 0; i <= k; i++) out.push(scale.lo + ((scale.hi - scale.lo) * i) / k); return out; }, [scale]);
  /* Time labels are spaced by their own width ("Sat 12 Dec 15:00" ≈ 100 px) and start half a step in, so none overlap or clip. */
  const labelEvery = Math.max(1, Math.ceil(vis.length / Math.max(2, Math.floor(plotW / (chart.tf === 'H1' || chart.tf === 'H4' ? 135 : 80)))));
  const timeLabel = (t: number) => (chart.tf === 'D1' || chart.tf === 'W1' ? eatDate(t, false) : chart.tf === 'H4' || chart.tf === 'H1' ? eatDate(t, false) + ' ' + eatClock(t) : eatClock(t));

  const levelLines: { p: number; label: string; color: string; dash: string }[] = [];
  if (indicators.levels && a) {
    for (const s of a.support ?? []) levelLines.push({ p: s, label: 'S', color: C.bull, dash: '2 4' });
    for (const r of a.resistance ?? []) levelLines.push({ p: r, label: 'R', color: C.bear, dash: '2 4' });
  }
  if (indicators.signal && levels) {
    if (levels.entry !== null) levelLines.push({ p: levels.entry, label: levels.side + ' entry', color: C.gold, dash: '' });
    if (levels.stopLoss !== null) levelLines.push({ p: levels.stopLoss, label: 'SL', color: C.bear, dash: '6 3' });
    if (levels.tp1 !== null) levelLines.push({ p: levels.tp1, label: 'TP1', color: C.bull, dash: '6 3' });
    if (levels.tp2 !== null) levelLines.push({ p: levels.tp2, label: 'TP2', color: C.bull, dash: '6 3' });
    if (levels.tp3 !== null) levelLines.push({ p: levels.tp3, label: 'TP3', color: C.bull, dash: '6 3' });
  }

  const body = () => {
    if (chart.state === 'unsupported') return <Empty title="No chart data for this market">{chart.detail}</Empty>;
    if (chart.state === 'idle' || (chart.state === 'loading' && !n)) return <Skeleton lines={6} />;
    if (chart.state === 'failed' && !n) return <Empty title="Chart data unavailable">{chart.detail || 'Candle history could not be read. It is retried on the next cycle.'}</Empty>;
    if (!n) return <Empty title="No closed candles">{chart.detail}</Empty>;
    let top = mainH;
    const panes = subPanes.map(k => {
      const y0 = top + 6; const h = subH - 14; top += subH;
      if (k === 'rsi') {
        const lo = 0, hi = 100;
        const y = (v: number) => y0 + (1 - (v - lo) / (hi - lo)) * h;
        return (
          <g key={k} data-pane="rsi">
            <line x1={padL} x2={padL + plotW} y1={y(70)} y2={y(70)} stroke={C.grid} strokeDasharray="3 3" />
            <line x1={padL} x2={padL + plotW} y1={y(30)} y2={y(30)} stroke={C.grid} strokeDasharray="3 3" />
            <path d={line('rsi', y0, h, lo, hi)} fill="none" stroke={C.e200} strokeWidth="1.3" />
            <text x={W - padR + 6} y={y0 + 10} className="mcc-axis">RSI 14 {typeof shown?.rsi === 'number' ? shown.rsi.toFixed(1) : '—'}</text>
          </g>
        );
      }
      if (k === 'macd') {
        const vals = vis.flatMap(b => [b.macd, b.macdSignal, b.macdHist]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        const m = vals.length ? Math.max(...vals.map(Math.abs)) || 1 : 1;
        const y = (v: number) => y0 + (1 - (v + m) / (2 * m)) * h;
        return (
          <g key={k} data-pane="macd">
            <line x1={padL} x2={padL + plotW} y1={y(0)} y2={y(0)} stroke={C.grid} />
            {vis.map((b, i) => (typeof b.macdHist === 'number' ? <rect key={i} x={xAt(i) - Math.max(1, step * 0.35)} width={Math.max(1, step * 0.7)} y={Math.min(y(0), y(b.macdHist))} height={Math.max(0.5, Math.abs(y(b.macdHist) - y(0)))} fill={b.macdHist >= 0 ? C.bull : C.bear} opacity="0.55" /> : null))}
            <path d={line('macd', y0, h, -m, m)} fill="none" stroke={C.e50} strokeWidth="1.2" />
            <path d={line('macdSignal', y0, h, -m, m)} fill="none" stroke={C.gold} strokeWidth="1.2" />
            <text x={W - padR + 6} y={y0 + 10} className="mcc-axis">MACD {typeof shown?.macdHist === 'number' ? shown.macdHist.toFixed(digits + 1) : '—'}</text>
          </g>
        );
      }
      const vals = vis.map(b => b.atr).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1;
      return (
        <g key={k} data-pane="atr">
          <path d={line('atr', y0, h, lo * 0.95, hi * 1.05 || 1)} fill="none" stroke={C.text} strokeWidth="1.2" />
          <text x={W - padR + 6} y={y0 + 10} className="mcc-axis">ATR 14 {typeof shown?.atr === 'number' ? fmtPrice(shown.atr, digits) : '—'}</text>
        </g>
      );
    });
    const volMax = hasVol ? Math.max(...vis.map(b => (typeof b.v === 'number' ? b.v : 0))) : 0;
    return (
      <svg role="img" aria-label={`${chart.symbol} ${chart.tf} candlestick chart, ${vis.length} closed candles`} viewBox={`0 0 ${W} ${H}`} width="100%" height={H}
        onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { setHover(null); onUp(); }} className="mcc-chart-svg">
        {ticks.map((p, i) => (
          <g key={i}>
            <line x1={padL} x2={padL + plotW} y1={yAt(p)} y2={yAt(p)} stroke={C.grid} />
            <text x={W - padR + 6} y={yAt(p) + 3} className="mcc-axis">{fmtPrice(p, digits)}</text>
          </g>
        ))}
        <defs><clipPath id={clipId}><rect x={padL} y={0} width={plotW} height={mainH} /></clipPath></defs>
        <g clipPath={`url(#${clipId})`} data-pane="price">
        {indicators.volume && hasVol ? vis.map((b, i) => (typeof b.v === 'number' && b.v > 0 ? <rect key={'v' + i} x={xAt(i) - step * 0.35} width={Math.max(1, step * 0.7)} y={mainH - 8 - (b.v / volMax) * (mainH * 0.18)} height={(b.v / volMax) * (mainH * 0.18)} fill={b.c >= b.o ? C.bull : C.bear} opacity="0.18" /> : null)) : null}
        {indicators.bb ? <><path d={priceLine('bbUpper')} fill="none" stroke={C.bb} strokeWidth="1" /><path d={priceLine('bbLower')} fill="none" stroke={C.bb} strokeWidth="1" /><path d={priceLine('bbMid')} fill="none" stroke={C.bb} strokeDasharray="3 3" strokeWidth="1" /></> : null}
        {vis.map((b, i) => {
          const up = b.c >= b.o; const col = up ? C.bull : C.bear; const x = xAt(i);
          const bw = Math.max(1, step * 0.62);
          return (
            <g key={b.t}>
              <line x1={x} x2={x} y1={yAt(b.h)} y2={yAt(b.l)} stroke={col} strokeWidth="1" />
              <rect x={x - bw / 2} width={bw} y={yAt(Math.max(b.o, b.c))} height={Math.max(1, Math.abs(yAt(b.o) - yAt(b.c)))} fill={col} />
            </g>
          );
        })}
        {indicators.ema200 ? <path d={priceLine('ema200')} fill="none" stroke={C.e200} strokeWidth="1.3" /> : null}
        {indicators.ema50 ? <path d={priceLine('ema50')} fill="none" stroke={C.e50} strokeWidth="1.3" /> : null}
        {indicators.ema20 ? <path d={priceLine('ema20')} fill="none" stroke={C.e20} strokeWidth="1.3" /> : null}
        {indicators.ema21 ? <path d={priceLine('ema21')} fill="none" stroke={C.e21} strokeWidth="1.2" /> : null}
        {indicators.ema9 ? <path d={priceLine('ema9')} fill="none" stroke={C.e9} strokeWidth="1.4" /> : null}
        {tl && tl.seg ? (() => {
          const s = tl.seg; const slope = (s.p2 - s.p1) / (s.i2 - s.i1); const pe = s.p1 + slope * (vis.length - 1 - s.i1);
          return <line data-trendline={tl.dir} x1={xAt(s.i1)} y1={yAt(s.p1)} x2={xAt(vis.length - 1)} y2={yAt(pe)} stroke={tl.dir === 'up' ? C.bull : C.bear} strokeWidth="1.2" strokeDasharray="5 3" />;
        })() : null}
        </g>
        {levelLines.filter(l => inRange(l.p)).map((l, i) => (
          <g key={'l' + i} data-level={l.label}>
            <line x1={padL} x2={padL + plotW} y1={yAt(l.p)} y2={yAt(l.p)} stroke={l.color} strokeDasharray={l.dash} strokeWidth="1" opacity="0.9" />
            <text x={padL + 4} y={yAt(l.p) - 3} className="mcc-axis" fill={l.color}>{l.label} {fmtPrice(l.p, digits)}</text>
          </g>
        ))}
        {inRange(livePrice) ? (
          <g data-live-line>
            <line x1={padL} x2={padL + plotW} y1={yAt(livePrice)} y2={yAt(livePrice)} stroke={C.live} strokeDasharray="1 3" />
            <rect x={W - padR + 1} y={yAt(livePrice) - 8} width={padR - 2} height={16} fill="#E0B45C" rx="2" />
            <text x={W - padR + 5} y={yAt(livePrice) + 4} className="mcc-axis live">{fmtPrice(livePrice, digits)}</text>
          </g>
        ) : null}
        {hover !== null && hb ? <line x1={xAt(hover)} x2={xAt(hover)} y1={0} y2={H - 20} stroke={C.text} strokeDasharray="2 3" opacity="0.6" /> : null}
        {panes}
        {vis.map((b, i) => (i % labelEvery === Math.floor(labelEvery / 2) ? <text key={'t' + i} x={xAt(i)} y={H - 6} textAnchor="middle" className="mcc-axis">{timeLabel(b.t)}</text> : null))}
      </svg>
    );
  };

  return (
    <div className="mcc-chart" onKeyDown={onKey}>
      <div className="mcc-chart-bar">
        <div className="mcc-seg" role="group" aria-label="Chart timeframe">
          {CHART_TIMEFRAMES.map(tf => <button type="button" key={tf} aria-pressed={chart.tf === tf} className={chart.tf === tf ? 'on' : ''} onClick={() => onTf(tf)}>{tf}</button>)}
        </div>
        <div className="mcc-seg zoom" role="group" aria-label="Zoom and pan">
          <button type="button" onClick={() => pan(10)} aria-label="Pan back in time" disabled={!n}>◀</button>
          <button type="button" onClick={() => zoom(1 / 1.25)} aria-label="Zoom in" disabled={!n}>+</button>
          <button type="button" onClick={() => zoom(1.25)} aria-label="Zoom out" disabled={!n}>−</button>
          <button type="button" onClick={() => pan(-10)} aria-label="Pan forward in time" disabled={!n}>▶</button>
          <button type="button" onClick={reset} aria-label="Reset zoom" disabled={!n}>Reset</button>
        </div>
      </div>
      <div className="mcc-chart-toggles" role="group" aria-label="Indicators">
        {TOGGLES.map(t => <label key={t.key} className={indicators[t.key] ? 'on' : ''}><input type="checkbox" checked={indicators[t.key]} onChange={e => onToggle({ [t.key]: e.target.checked })} />{t.label}</label>)}
      </div>
      <div className="mcc-ohlc" aria-live="off">
        {shown ? <>
          <span>{hb ? timeLabel(hb.t) + ' EAT' : 'Last closed'}</span>
          <span>O <b>{fmtPrice(shown.o, digits)}</b></span><span>H <b>{fmtPrice(shown.h, digits)}</b></span>
          <span>L <b>{fmtPrice(shown.l, digits)}</b></span><span>C <b className={shown.c >= shown.o ? 'up' : 'down'}>{fmtPrice(shown.c, digits)}</b></span>
          {indicators.ema9 ? <span style={{ color: C.e9 }}>EMA9 {fmtPrice(shown.ema9 ?? null, digits)}</span> : null}
          {indicators.ema21 ? <span style={{ color: C.e21 }}>EMA21 {fmtPrice(shown.ema21 ?? null, digits)}</span> : null}
          {indicators.ema20 ? <span className="k-e20">EMA20 {fmtPrice(shown.ema20 ?? null, digits)}</span> : null}
          {indicators.ema50 ? <span className="k-e50">EMA50 {fmtPrice(shown.ema50 ?? null, digits)}</span> : null}
          {indicators.ema200 ? <span className="k-e200">EMA200 {fmtPrice(shown.ema200 ?? null, digits)}</span> : null}
        </> : <span>—</span>}
      </div>
      <div ref={wrapRef} className="mcc-chart-plot" tabIndex={0} aria-label="Chart. Use + and − to zoom, arrow keys to pan, Home to reset.">{body()}</div>
      <div className="mcc-chart-foot">
        <span>{n ? `${vis.length} of ${n} closed ${chart.tf} candles` : ''}{chart.state === 'loading' && n ? ' · updating…' : ''}</span>
        <span>{indicators.volume && !hasVol && n ? 'Volume: not supplied by this provider' : ''}</span>
        <span>{chart.source ? 'Source: ' + chart.source : ''}{livePrice !== null && liveAt ? ' · live line = tick at ' + eatClock(liveAt, true) + ' EAT' : ''}</span>
      </div>
    </div>
  );
}

export function levelsFrom(r: Reading | null, signal: string): ChartLevels | null {
  if (!r || (signal !== 'BUY' && signal !== 'SELL') || r.side !== signal) return null;
  return { side: signal, entry: r.entry, stopLoss: r.stopLoss, tp1: r.tp1, tp2: r.tp2, tp3: r.tp3 };
}
