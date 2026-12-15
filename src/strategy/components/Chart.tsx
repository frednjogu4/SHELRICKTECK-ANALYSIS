/*
 * Candlestick chart (SVG) of the loaded XAU/USD candles for one timeframe, with
 * overlays drawn from the SAME analysis the panels show. No candle is ever
 * generated: an unavailable timeframe draws nothing. The forming candle is
 * drawn hollow and labelled; it takes no part in any confirmation.
 */
import { useMemo, type ReactElement } from 'react';
import { emaSeries } from '../../command/indicators.ts';
import type { Analysis, Candle, Series, Tf } from '../types.ts';
import { TFS } from '../types.ts';
import { fmt } from '../structure.ts';
import { OVERLAYS, type Overlay } from '../store.ts';
import { Sample, utcS } from './bits.tsx';

const W = 960, H = 420, PADL = 8, PADR = 70, PADT = 14, PADB = 26, MAXBARS = 120;
const BULL = '#2ECC8F', BEAR = '#F0616D', GOLD = '#E0B45C', NEU = '#8B95A7';

export interface ChartProps {
  a: Analysis;
  series: Readonly<Record<Tf, Series>>;
  tf: Tf;
  overlays: Readonly<Record<Overlay, boolean>>;
  emaFast: number;
  emaSlow: number;
  onTf(tf: Tf): void;
  onToggle(o: Overlay): void;
}

export function Chart({ a, series, tf, overlays, emaFast, emaSlow, onTf, onToggle }: ChartProps) {
  const s = series[tf], t = a.tfs[tf];
  const view = useMemo(() => {
    const all = s.candles;
    const start = Math.max(0, all.length - MAXBARS);
    const bars = all.slice(start);
    const closes = all.map(c => c.c);
    const ef = emaSeries(closes, emaFast).slice(start), es = emaSeries(closes, emaSlow).slice(start);
    return { bars, start, ef, es };
  }, [s, emaFast, emaSlow]);
  const { bars, start } = view;
  const forming = s.forming;
  const slots = bars.length + (forming ? 1 : 0);
  const drawable = (s.status === 'OK' || s.status === 'STALE' || s.status === 'INSUFFICIENT') && bars.length > 1;

  let body: ReactElement;
  if (!drawable) body = <div className="sb-empty" data-chart-empty={tf}>{tf}: {s.reason ?? 'no candles'} — no chart is drawn rather than an invented one.</div>;
  else {
    const t0 = (bars[0] as Candle).t;
    const idx = new Map<number, number>(); bars.forEach((b, i) => idx.set(b.t, i));
    /* every overlay time is the open time of a loaded candle; anything outside the visible window is skipped */
    const xIdx = (time: number) => idx.get(time) ?? -1;
    const lo0 = Math.min(...bars.map(b => b.l), ...(forming ? [forming.l] : [])), hi0 = Math.max(...bars.map(b => b.h), ...(forming ? [forming.h] : []));
    const padY = (hi0 - lo0) * 0.06 || 1;
    const lo = lo0 - padY, hi = hi0 + padY;
    const cw = (W - PADL - PADR) / slots;
    const x = (i: number) => PADL + cw * (i + 0.5);
    const y = (p: number) => PADT + (hi - p) / (hi - lo) * (H - PADT - PADB);
    const inY = (p: number) => p >= lo && p <= hi;
    const right = W - PADR;
    const firstT = t0;
    const ovl: ReactElement[] = [];
    /* right-edge labels are laid out after collection so close levels do not overprint each other */
    const labels: { key: string; y: number; color: string; text: string }[] = [];
    const hline = (key: string, p: number, color: string, label: string, kind: string, dash = '4 3') => {
      if (!inY(p)) return;
      ovl.push(<g key={key} data-overlay={kind} data-price={p}><line x1={PADL} x2={right} y1={y(p)} y2={y(p)} stroke={color} strokeDasharray={dash} strokeWidth={1} opacity={0.75} /></g>);
      labels.push({ key, y: y(p), color, text: label });
    };
    if (overlays.fvg) for (const f of t.fvgs) {
      if (f.t < firstT || f.status === 'FILLED') continue;
      const i = xIdx(f.t); if (i < 0) continue;
      const top = Math.min(hi, f.top), bot = Math.max(lo, f.bottom); if (top <= bot) continue;
      ovl.push(<rect key={'f' + f.id} data-overlay="fvg" data-zone-top={f.top} data-zone-bottom={f.bottom} x={x(i) - cw / 2} y={y(top)} width={right - x(i) + cw / 2} height={Math.max(1, y(bot) - y(top))} fill={f.dir === 'BULLISH' ? BULL : BEAR} opacity={0.1} />);
    }
    if (overlays.ob) for (const o of t.orderBlocks) {
      if (o.t < firstT || o.status === 'INVALIDATED') continue;
      const i = xIdx(o.t); if (i < 0) continue;
      const top = Math.min(hi, o.top), bot = Math.max(lo, o.bottom); if (top <= bot) continue;
      ovl.push(<rect key={'o' + o.id} data-overlay="ob" data-zone-top={o.top} data-zone-bottom={o.bottom} x={x(i) - cw / 2} y={y(top)} width={right - x(i) + cw / 2} height={Math.max(1, y(bot) - y(top))} fill="none" stroke={o.dir === 'BULLISH' ? BULL : BEAR} strokeWidth={1} opacity={o.status === 'MITIGATED' ? 0.35 : 0.8} />);
    }
    if (overlays.sr) t.levels.forEach((l, k) => hline('sr' + k, l.price, l.kind === 'SUPPORT' ? BULL : BEAR, (l.kind === 'SUPPORT' ? 'S ' : 'R ') + fmt(l.price), 'sr', '2 3'));
    if (overlays.liquidity) t.liquidity.filter(l => l.status === 'UNTAKEN').slice(0, 8).forEach(l => hline('lq' + l.id, l.price, GOLD, l.kind.replace('SWING_', '') + ' ' + fmt(l.price), 'liquidity', '1 3'));
    if (overlays.pdh) a.liquidity.filter(l => l.kind === 'PDH' || l.kind === 'PDL' || l.kind === 'PWH' || l.kind === 'PWL').forEach(l => hline('pd' + l.kind, l.price, l.kind.startsWith('PW') ? '#b48cf0' : '#6fb6ff', l.kind + ' ' + fmt(l.price), 'pdh', '6 3'));
    if (overlays.ema) for (const [key, ser, color] of [['ef', view.ef, GOLD], ['es', view.es, '#6fb6ff']] as const) {
      const pts = ser.map((v, i) => v === null || !inY(v) ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`).filter(Boolean);
      if (pts.length > 1) ovl.push(<polyline key={key} data-overlay="ema" points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.2} opacity={0.85} />);
    }
    if (overlays.trendlines) {
      const up = t.trend === 'UPTREND', down = t.trend === 'DOWNTREND';
      const pts = up ? t.swings.filter(sw => sw.kind === 'LOW') : down ? t.swings.filter(sw => sw.kind === 'HIGH') : [];
      const p1 = pts[pts.length - 2], p2 = pts[pts.length - 1];
      if (p1 && p2 && p1.t >= firstT && (up ? p2.price > p1.price : p2.price < p1.price)) {
        const i1 = xIdx(p1.t), i2 = xIdx(p2.t);
        if (i1 >= 0 && i2 > i1) {
          const slope = (p2.price - p1.price) / (i2 - i1), iEnd = slots - 1, pEnd = p2.price + slope * (iEnd - i2);
          ovl.push(<line key="tl" data-overlay="trendlines" x1={x(i1)} y1={y(p1.price)} x2={x(iEnd)} y2={y(Math.max(lo, Math.min(hi, pEnd)))} stroke={up ? BULL : BEAR} strokeWidth={1.3} strokeDasharray="7 4" />);
        }
      }
    }
    if (overlays.breaks) for (const e of t.events) {
      if (e.swingT < firstT) continue;
      const i1 = xIdx(e.swingT), i2 = e.status === 'PROVISIONAL' ? slots - 1 : xIdx(e.t);
      if (i1 < 0 || i2 < 0 || !inY(e.level)) continue;
      const c = e.dir === 'BULLISH' ? BULL : BEAR;
      ovl.push(<g key={'b' + e.id} data-overlay="breaks" data-event={e.type} data-price={e.level}><line x1={x(i1)} x2={x(i2)} y1={y(e.level)} y2={y(e.level)} stroke={c} strokeWidth={1} strokeDasharray={e.status === 'PROVISIONAL' ? '2 2' : undefined} /><text x={(x(i1) + x(i2)) / 2} y={y(e.level) + (e.dir === 'BULLISH' ? -3 : 10)} fill={c} fontSize={9} textAnchor="middle">{e.type}{e.status === 'PROVISIONAL' ? '?' : ''}</text></g>);
    }
    if (overlays.swings) for (const sw of t.swings) {
      const i = idx.get(sw.t); if (i === undefined) continue;
      const hiSw = sw.kind === 'HIGH';
      ovl.push(<text key={'s' + sw.t + sw.kind} data-overlay="swings" data-price={sw.price} x={x(i)} y={hiSw ? y(sw.price) - 4 : y(sw.price) + 11} fill={sw.label === 'HH' || sw.label === 'HL' ? BULL : sw.label ? BEAR : NEU} fontSize={9} textAnchor="middle">{sw.label ?? (hiSw ? 'H' : 'L')}</text>);
    }
    labels.sort((p, q) => p.y - q.y);
    for (let k = 1; k < labels.length; k++) { const prev = labels[k - 1] as (typeof labels)[number], cur = labels[k] as (typeof labels)[number]; if (cur.y - prev.y < 10) cur.y = prev.y + 10; }
    const labelEls = labels.map(l => <text key={'lb' + l.key} x={right + 3} y={l.y + 3} fill={l.color} fontSize={9.5} data-overlay-label>{l.text}</text>);
    const ticks = 5, gridP = Array.from({ length: ticks + 1 }, (_, k) => lo + (hi - lo) * k / ticks);
    body = (
      <svg className="sb-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`XAU/USD ${tf} candles, ${bars.length} closed${forming ? ' plus the forming candle' : ''}`} data-chart-tf={tf} data-bars={bars.length}>
        {gridP.map((p, k) => <g key={'g' + k}><line x1={PADL} x2={right} y1={y(p)} y2={y(p)} stroke="#1A2130" />{labels.some(l => Math.abs(l.y - y(p)) < 10) ? null : <text x={right + 3} y={y(p) + 3} fill={NEU} fontSize={9}>{fmt(p)}</text>}</g>)}
        {[0, Math.floor(bars.length / 2), bars.length - 1].map(i => <text key={'tx' + i} x={x(i)} y={H - 8} fill={NEU} fontSize={9} textAnchor="middle">{utcS((bars[i] as Candle).t).slice(5)}</text>)}
        {ovl}
        {labelEls}
        {bars.map((b, i) => {
          const c = b.c >= b.o ? BULL : BEAR, top = y(Math.max(b.o, b.c)), bh = Math.max(1, Math.abs(y(b.o) - y(b.c)));
          return <g key={b.t} data-candle={b.t}><line x1={x(i)} x2={x(i)} y1={y(b.h)} y2={y(b.l)} stroke={c} strokeWidth={1} /><rect x={x(i) - cw * 0.35} y={top} width={Math.max(1, cw * 0.7)} height={bh} fill={c} /></g>;
        })}
        {forming && (() => { const i = bars.length, c = forming.c >= forming.o ? BULL : BEAR; return <g data-forming="1" opacity={0.7}><line x1={x(i)} x2={x(i)} y1={y(forming.h)} y2={y(forming.l)} stroke={c} strokeDasharray="2 2" /><rect x={x(i) - cw * 0.35} y={y(Math.max(forming.o, forming.c))} width={Math.max(1, cw * 0.7)} height={Math.max(1, Math.abs(y(forming.o) - y(forming.c)))} fill="none" stroke={c} strokeDasharray="2 2" /></g>; })()}
      </svg>
    );
  }
  return (
    <section className="sb-card" aria-labelledby="sb-chart-h" data-testid="sb-chart" style={{ marginTop: 12 }}>
      <h3 id="sb-chart-h"><span>XAU/USD chart · {tf}</span>{a.sample && <Sample />}</h3>
      <div className="sb-chartbar" role="group" aria-label="Chart timeframe">
        {TFS.map(x => <button key={x} type="button" className="sb-btn" aria-pressed={x === tf} onClick={() => onTf(x)} data-chart-tf-btn={x}>{x}</button>)}
      </div>
      <div className="sb-chartbar" role="group" aria-label="Chart overlays">
        {OVERLAYS.map(o => <label key={o.id} className="sb-chk"><input type="checkbox" checked={overlays[o.id]} onChange={() => onToggle(o.id)} data-overlay-toggle={o.id} />{o.label}</label>)}
      </div>
      {body}
      <p className="sb-note">{s.sample ? 'SAMPLE DATA — synthetic candles for demonstration, not market prices. ' : ''}{bars.length} closed {tf} candles from {s.source}{forming ? '; the dashed candle is still forming and is excluded from every confirmation' : ''}. Overlays come from the same analysis as the panels ({a.id}).{start > 0 ? ` Showing the latest ${bars.length} of ${s.candles.length}.` : ''}</p>
    </section>
  );
}
