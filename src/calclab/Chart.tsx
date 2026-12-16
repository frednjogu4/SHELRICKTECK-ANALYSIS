/* SVG charts for calculator results: price levels (optionally over candles), line panes and bars. */
import { useMemo, useState, type MouseEvent } from 'react';
import type { ChartSpec, Tone } from './types.ts';

const TONE: Record<Tone, string> = { bull: '#2ecc8f', bear: '#f0616d', gold: '#e0b45c', muted: '#6b7587', warn: '#f0b84a', neutral: '#a0a8b7' };
const W = 720;
const fmtN = (v: number, dp: number) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: Math.min(dp, 8), maximumFractionDigits: Math.min(dp, 8) }) : 'N/A');

function LevelsChart({ c }: { c: Extract<ChartSpec, { kind: 'levels' }> }) {
  const H = c.bars?.length ? 300 : Math.max(220, 50 + c.levels.length * 26);
  const prices = [...c.levels.map(l => l.price), ...(c.ref != null ? [c.ref] : []), ...(c.bars ?? []).flatMap(b => [b.h, b.l])].filter(Number.isFinite);
  if (!prices.length) return null;
  let lo = Math.min(...prices), hi = Math.max(...prices);
  if (hi === lo) { hi += Math.abs(hi) * 0.001 || 1; lo -= Math.abs(lo) * 0.001 || 1; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const plotW = W - 150, y = (p: number) => 14 + ((hi - p) / (hi - lo)) * (H - 28);
  const bars = c.bars ?? [];
  const bw = bars.length ? plotW / bars.length : 0;
  const sorted = [...c.levels].sort((a, b) => b.price - a.price);
  /* keep labels from overlapping */
  const labelY: number[] = [];
  sorted.forEach((l, i) => { let ly = y(l.price); if (i && ly - (labelY[i - 1] as number) < 12) ly = (labelY[i - 1] as number) + 12; labelY.push(ly); });
  return (
    <svg className="cl2-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Price levels chart">
      {bars.map((b, i) => {
        const x = 8 + i * bw + bw / 2, up = b.c >= b.o;
        const col = up ? '#2ecc8f' : '#f0616d';
        return <g key={b.t}><line x1={x} x2={x} y1={y(b.h)} y2={y(b.l)} stroke={col} strokeWidth="1" opacity=".75" /><rect x={x - Math.max(1, bw * 0.32)} width={Math.max(2, bw * 0.64)} y={Math.min(y(b.o), y(b.c))} height={Math.max(1, Math.abs(y(b.o) - y(b.c)))} fill={col} opacity=".75" /></g>;
      })}
      {sorted.map((l, i) => (
        <g key={l.label + i}>
          <line x1={8} x2={plotW + 8} y1={y(l.price)} y2={y(l.price)} stroke={TONE[l.tone]} strokeWidth={l.tone === 'gold' ? 1.6 : 1.1} opacity=".9" />
          <text x={plotW + 14} y={(labelY[i] as number) + 3.5} style={{ fill: TONE[l.tone] }}>{l.label} {fmtN(l.price, c.digits)}</text>
        </g>
      ))}
      {c.ref != null && <g><line x1={8} x2={plotW + 8} y1={y(c.ref)} y2={y(c.ref)} stroke="#f4f6fa" strokeDasharray="5 4" strokeWidth="1.2" /><text x={12} y={y(c.ref) - 4} style={{ fill: '#f4f6fa' }}>reference {fmtN(c.ref, c.digits)}</text></g>}
    </svg>
  );
}

function LineChart({ c }: { c: Extract<ChartSpec, { kind: 'line' }> }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = c.xLabels.length;
  const panes = c.series.some(s => (s.pane ?? 0) === 1) ? [0, 1] : [0];
  const PH = [200, 110], GAP = 18, H = 22 + PH[0]! + (panes.length > 1 ? GAP + PH[1]! : 0) + 22;
  const plotW = W - 80;
  const x = (i: number) => 8 + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const scales = useMemo(() => panes.map(p => {
    const vals = c.series.filter(s => (s.pane ?? 0) === p).flatMap(s => s.points).filter((v): v is number => v !== null && Number.isFinite(v));
    (c.hlines ?? []).filter(h => (h.pane ?? 0) === p).forEach(h => vals.push(h.y));
    let lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1;
    if (hi === lo) { hi += Math.abs(hi) * 0.01 || 1; lo -= Math.abs(lo) * 0.01 || 1; }
    const pad = (hi - lo) * 0.06;
    const top = p === 0 ? 14 : 14 + PH[0]! + GAP;
    return { lo: lo - pad, hi: hi + pad, top, h: PH[p]! };
  }), [c, panes.length]);
  const y = (p: number, v: number) => { const s = scales[p]!; return s.top + ((s.hi - v) / (s.hi - s.lo)) * s.h; };
  const path = (pts: readonly (number | null)[], p: number) => {
    let d = '', pen = false;
    pts.forEach((v, i) => { if (v === null || !Number.isFinite(v)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p, v).toFixed(1)}`; pen = true; });
    return d;
  };
  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - 8) / plotW) * (n - 1)))));
  };
  const ticks = n > 1 ? [0, Math.floor(n / 3), Math.floor((2 * n) / 3), n - 1] : [0];
  return (
    <>
      <svg className="cl2-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Line chart" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {scales.map((s, p) => <g key={p}>
          <rect x={8} y={s.top} width={plotW} height={s.h} fill="none" stroke="rgba(255,255,255,.06)" />
          <text x={plotW + 14} y={s.top + 9}>{fmtN(s.hi, c.digits)}</text>
          <text x={plotW + 14} y={s.top + s.h}>{fmtN(s.lo, c.digits)}</text>
        </g>)}
        {(c.hlines ?? []).map((h, i) => { const p = Math.min(panes.length - 1, h.pane ?? 0); return <g key={i}><line x1={8} x2={plotW + 8} y1={y(p, h.y)} y2={y(p, h.y)} stroke="rgba(255,255,255,.18)" strokeDasharray="3 4" /><text x={plotW + 14} y={y(p, h.y) + 3}>{h.label}</text></g>; })}
        {c.series.map((s, i) => <path key={i} d={path(s.points, Math.min(panes.length - 1, s.pane ?? 0))} fill="none" stroke={s.color} strokeWidth={s.label === 'Close' ? 1 : 1.6} opacity={s.label === 'Close' ? 0.55 : 1} />)}
        {ticks.map(i => <text key={i} x={Math.min(x(i), plotW - 40)} y={H - 6}>{c.xLabels[i]}</text>)}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={10} y2={H - 20} stroke="rgba(224,180,92,.5)" />}
      </svg>
      <div className="cl2-legend">
        {hover !== null && <span className="mono">{c.xLabels[hover]}</span>}
        {c.series.map((s, i) => <span key={i}><i style={{ background: s.color }} />{s.label}{hover !== null ? <b className="mono"> {s.points[hover] != null ? fmtN(s.points[hover] as number, c.digits) : 'N/A'}</b> : null}</span>)}
      </div>
    </>
  );
}

function BarsChart({ c }: { c: Extract<ChartSpec, { kind: 'bars' }> }) {
  const H = 200, plotW = W - 20;
  const vals = c.bars.map(b => b.value).filter((v): v is number => v !== null && Number.isFinite(v));
  const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  const span = hi - lo || 1;
  const y = (v: number) => 16 + ((hi - v) / span) * (H - 50);
  const bw = plotW / Math.max(1, c.bars.length);
  return (
    <svg className="cl2-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Bar chart">
      <line x1={10} x2={W - 10} y1={y(0)} y2={y(0)} stroke="rgba(255,255,255,.2)" />
      {c.bars.map((b, i) => {
        const x = 10 + i * bw;
        if (b.value === null) return <text key={i} x={x + bw / 2 - 10} y={y(0) - 4}>N/A</text>;
        const top = Math.min(y(b.value), y(0)), h = Math.max(1, Math.abs(y(b.value) - y(0)));
        return <g key={i}><rect x={x + bw * 0.18} width={bw * 0.64} y={top} height={h} rx="2" fill={TONE[b.tone]} opacity=".85" /><text x={x + bw / 2} y={H - 18} textAnchor="middle">{b.label}</text>{c.bars.length <= 16 && <text x={x + bw / 2} y={top - 4} textAnchor="middle">{fmtN(b.value, c.digits)}</text>}</g>;
      })}
      <text x={12} y={12}>{c.unit}</text>
    </svg>
  );
}

export function ResultChart({ chart }: { chart: ChartSpec }) {
  if (chart.kind === 'levels') return <LevelsChart c={chart} />;
  if (chart.kind === 'line') return <LineChart c={chart} />;
  return <BarsChart c={chart} />;
}
