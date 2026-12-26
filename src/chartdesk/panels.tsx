/*
 * Chart Desk side panels: right (Overview, Structure, Liquidity, MTF, Chart
 * Intelligence), bottom (Volume, RSI, MACD, ATR, Structure, Economic News,
 * Historical Data, Chart Info), and the dialogs (indicators, layouts, marker
 * details). All text is rendered as React text — no HTML strings.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DeskSnap, DeskStore, PaneView } from './store.ts';
import type { Bar, BottomTab, IndKind, IndicatorInst, RightTab } from './types.ts';
import { INFORMATIONAL, SMC_LABEL, SMC_LAYERS } from './types.ts';
import { IND_DEFS, PRESETS, compute, indLabel, newIndicator, paramOf } from './indicators.ts';
import { SMC_RULES } from './smc.ts';
import { TF, AGG_RULES } from './timeframes.ts';
import { AXIS_W, drawSub, fmtPrice, layoutOf, visibleRange, fitViewport, observeSize, type Viewport } from './render.ts';
import { DESK_APP_BUDGET, APP_CAP, MT5_CAP } from './data.ts';
import { LIQ_LABEL } from '../strategy/types.ts';
import { fmt, iso } from '../strategy/structure.ts';
import { maStrategyText } from '../../server/lib/mastrategy.js';

const pct = (v: number | null, d = 2) => (v === null ? 'N/A' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`);
const ago = (ms: number, now: number) => { const s = Math.max(0, Math.round((now - ms) / 1000)); return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
const tone = (d: string) => (/BULL|UP|DEMAND|DISCOUNT/.test(d) ? 'bull' : /BEAR|DOWN|SUPPLY|PREMIUM/.test(d) ? 'bear' : 'neutral');

function Kv({ k, v, t }: { k: string; v: string; t?: string | undefined }) { return <div className="cd-kv"><span>{k}</span><b data-tone={t}>{v}</b></div>; }
function Empty({ children }: { children: React.ReactNode }) { return <div className="cd-empty">{children}</div>; }

/* ===================================================== right panel */
const RIGHT_LABEL: Record<RightTab, string> = { overview: 'Overview', structure: 'Structure', liquidity: 'Liquidity', mtf: 'MTF', intel: 'Intelligence' };

export function RightPanel({ snap, store }: { snap: DeskSnap; store: DeskStore }) {
  const tab = snap.ws.ui.rightTab;
  return (
    <aside className="cd-right" aria-label="Analysis panel">
      <div className="cd-tabs" role="tablist">
        {(Object.keys(RIGHT_LABEL) as RightTab[]).map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => store.setRightTab(t)}>{RIGHT_LABEL[t]}</button>)}
        <button type="button" className="cd-x" title="Collapse panel" aria-label="Collapse analysis panel" onClick={() => store.setUi({ right: false })}>›</button>
      </div>
      <div className="cd-right-body">
        {tab === 'overview' ? <Overview snap={snap} /> : tab === 'structure' ? <Structure p={snap.active} /> : tab === 'liquidity' ? <Liquidity p={snap.active} /> : tab === 'mtf' ? <Mtf snap={snap} store={store} /> : <IntelTab snap={snap} />}
      </div>
    </aside>
  );
}

function Overview({ snap }: { snap: DeskSnap }) {
  const p = snap.active, q = p.quote, s = p.series, inst = p.inst, smc = p.smc;
  const d = inst?.digits ?? 2;
  const closed = s.closed;
  const last = closed[closed.length - 1];
  const hi = closed.length ? Math.max(...closed.slice(-50).map(b => b.h)) : null, lo = closed.length ? Math.min(...closed.slice(-50).map(b => b.l)) : null;
  return (
    <div className="cd-sec">
      <h4>{inst ? `${inst.id} · ${inst.name}` : 'Unknown instrument'}</h4>
      <Kv k="Price" v={q.price !== null ? fmtPrice(q.price, d) : 'N/A'} />
      <Kv k="Quote status" v={q.state} t={q.state === 'LIVE' ? 'bull' : q.state === 'DELAYED' ? 'warn' : 'neutral'} />
      <Kv k="Quote provider" v={q.provider} />
      {q.at ? <Kv k="Last tick" v={`${new Date(q.at).toLocaleTimeString()} (${ago(q.at, snap.now)})`} /> : null}
      <Kv k="Change" v={q.change !== null ? `${fmtPrice(q.change, d)} (${pct(q.changePct)})` : 'N/A'} t={q.change === null ? undefined : q.change >= 0 ? 'bull' : 'bear'} />
      <p className="cd-note">{q.changeBasis}</p>
      <Kv k="Market" v={p.marketOpen ? 'Open (session hours)' : 'Closed (weekend)'} />
      <h4>Chart data</h4>
      <Kv k="Candles" v={s.feed || 'N/A'} />
      <Kv k="Status" v={s.status} t={s.status === 'OK' ? 'bull' : s.status === 'STALE' || s.status === 'INSUFFICIENT' ? 'warn' : 'bear'} />
      <Kv k="Timeframe" v={`${TF[p.cfg.tf].label}${s.built ? ` (built from ${s.built.from})` : ' (native)'}`} />
      <Kv k="Closed candles" v={String(s.closedCount)} />
      <Kv k="Forming candle" v={s.formingIndex >= 0 ? (s.liveTick ? 'yes — updated by live tick' : 'yes — as sent by the provider') : 'none'} />
      <Kv k="Last closed" v={last ? iso(last.t) : 'N/A'} />
      {s.note ? <p className="cd-note">{s.note}</p> : null}
      <h4>Range &amp; volatility</h4>
      <Kv k="50-candle high" v={hi !== null ? fmtPrice(hi, d) : 'N/A'} />
      <Kv k="50-candle low" v={lo !== null ? fmtPrice(lo, d) : 'N/A'} />
      <Kv k="ATR 14" v={smc?.atr != null ? `${fmtPrice(smc.atr, d)}${last ? ` (${((smc.atr / last.c) * 100).toFixed(2)} %)` : ''}` : 'N/A'} />
      <Kv k="Structure trend" v={smc?.ok ? smc.trend : 'N/A'} t={smc?.ok ? tone(smc.trend) : undefined} />
      <Kv k="Dealing range" v={smc?.pd ? smc.pd.zone : 'N/A'} t={smc?.pd ? tone(smc.pd.zone) : undefined} />
      <p className="cd-disclaimer">{INFORMATIONAL}</p>
    </div>
  );
}

function Structure({ p }: { p: PaneView }) {
  const r = p.smc;
  if (!r) return <Empty>No candles for structure analysis.</Empty>;
  if (!r.ok) return <Empty>{r.reason}</Empty>;
  const ev = [...r.events].sort((a, b) => b.t - a.t);
  const labelled = r.swings.filter(s => s.label).slice(-8).reverse();
  return (
    <div className="cd-sec">
      <h4>{p.cfg.symbol} · {TF[p.cfg.tf].short} structure</h4>
      <Kv k="Trend (swings)" v={r.trend} t={tone(r.trend)} />
      <Kv k="Range state" v={r.range?.state ?? 'N/A'} />
      {r.range ? <p className="cd-note">{r.range.evidence}</p> : null}
      {r.pd ? <><Kv k="Premium / discount" v={r.pd.zone} t={tone(r.pd.zone)} /><p className="cd-note">{r.pd.evidence}</p></> : null}
      <h4>Breaks (external, close-confirmed)</h4>
      {ev.length ? ev.slice(0, 12).map(e => (
        <div key={e.id} className="cd-item" data-tone={tone(e.dir)}>
          <div className="cd-item-h"><b>{e.type} {e.dir === 'BULLISH' ? '▲' : '▼'} {fmt(e.level)}</b><span className={`cd-badge ${e.status === 'CONFIRMED' ? 'good' : 'warn'}`}>{e.status}</span></div>
          <div className="cd-item-m">{iso(e.t)} · {e.tf} · {e.initial ? 'first break of the series' : e.type === 'CHOCH' ? 'against prior trend' : 'with trend'}</div>
          <div className="cd-item-e">{e.evidence}</div>
        </div>
      )) : <Empty>No confirmed break in the loaded candles.</Empty>}
      <h4>Latest swings</h4>
      <div className="cd-chips">{labelled.length ? labelled.map(s => <span key={s.kind + s.t} className="cd-chip" data-tone={s.kind === 'HIGH' ? 'bear' : 'bull'} title={iso(s.t)}>{s.label} {fmt(s.price)}</span>) : <span className="cd-note">N/A</span>}</div>
      <h4>Internal breaks (recent)</h4>
      {r.internal.length ? r.internal.slice(-5).reverse().map(e => <div key={e.id} className="cd-line" data-tone={tone(e.dir)}>{e.type} {e.dir === 'BULLISH' ? '▲' : '▼'} {fmt(e.level)} · {iso(e.t)}</div>) : <Empty>None.</Empty>}
    </div>
  );
}

function Liquidity({ p }: { p: PaneView }) {
  const r = p.smc;
  if (!r) return <Empty>No candles for liquidity analysis.</Empty>;
  if (!r.ok) return <Empty>{r.reason}</Empty>;
  const liq = [...r.liquidity].sort((a, b) => b.price - a.price);
  return (
    <div className="cd-sec">
      <h4>Liquidity pools</h4>
      {liq.length ? liq.map(l => (
        <div key={l.id} className="cd-item" data-tone={l.side === 'BUY_SIDE' ? 'bear' : 'bull'}>
          <div className="cd-item-h"><b>{LIQ_LABEL[l.kind]} {fmt(l.price)}</b><span className={`cd-badge ${l.status === 'UNTAKEN' ? 'good' : 'muted'}`}>{l.status}</span></div>
          <div className="cd-item-m">{l.side === 'BUY_SIDE' ? 'Buy-side (above highs)' : 'Sell-side (below lows)'} · {iso(l.t)}{l.statusT ? ` · ${l.status.toLowerCase()} ${iso(l.statusT)}` : ''}</div>
          <div className="cd-item-e">{l.note}</div>
        </div>
      )) : <Empty>No swing liquidity found.</Empty>}
      <h4>Sweeps</h4>
      {r.sweeps.length ? [...r.sweeps].reverse().slice(0, 8).map(w => <div key={w.id} className="cd-item" data-tone={w.side === 'BUY_SIDE' ? 'bear' : 'bull'}><div className="cd-item-h"><b>{w.side === 'BUY_SIDE' ? 'Buy-side sweep' : 'Sell-side sweep'} {fmt(w.level)}</b><span className="cd-badge muted">{iso(w.t)}</span></div><div className="cd-item-e">{w.evidence}</div></div>) : <Empty>No sweep in the loaded candles.</Empty>}
      <p className="cd-note">All zones are listed here. The chart draws order blocks that are not invalidated and unfilled gaps within {r.cfg.zoneNearAtr} ATR of the last close (CURRENT), so old zones do not bury the price.</p>
      <h4>Order blocks</h4>
      {r.obs.length ? r.obs.map(o => <div key={o.id} className="cd-item" data-tone={tone(o.dir)}><div className="cd-item-h"><b>{o.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} OB {fmt(o.bottom)}–{fmt(o.top)}</b><span className={`cd-badge ${o.status === 'ACTIVE' || o.status === 'RETESTED_HELD' ? 'good' : 'muted'}`}>{o.status.replace('_', ' ')}</span></div><div className="cd-item-m">{iso(o.t)} · confirmed by {o.breakType} {iso(o.breakT)}{o.retestT ? ` · revisited ${iso(o.retestT)}` : ''}</div><div className="cd-item-e">{o.evidence}</div></div>) : <Empty>No order block meets the displacement rule.</Empty>}
      <h4>Fair value gaps</h4>
      {r.fvgs.length ? r.fvgs.map(f => <div key={f.id} className="cd-item" data-tone={tone(f.dir)}><div className="cd-item-h"><b>{f.dir === 'BULLISH' ? 'Bullish' : 'Bearish'} FVG {fmt(f.bottom)}–{fmt(f.top)}</b><span className={`cd-badge ${f.status === 'FILLED' ? 'muted' : 'good'}`}>{f.status} · {f.filledPct}%</span></div><div className="cd-item-m">{iso(f.t)} · {f.relevance}</div></div>) : <Empty>No fair value gap meets the rule.</Empty>}
      <h4>Supply / demand</h4>
      {r.sd.length ? r.sd.map(z => <div key={z.id} className="cd-item" data-tone={z.kind === 'DEMAND' ? 'bull' : 'bear'}><div className="cd-item-h"><b>{z.kind === 'DEMAND' ? 'Demand' : 'Supply'} {fmt(z.bottom)}–{fmt(z.top)}</b><span className={`cd-badge ${z.status === 'FRESH' ? 'good' : 'muted'}`}>{z.status}</span></div><div className="cd-item-e">{z.evidence}{z.statusT ? ` Status since ${iso(z.statusT)}.` : ''}</div></div>) : <Empty>No base-and-departure zone found.</Empty>}
      <details className="cd-rules"><summary>Detection rules</summary>{SMC_RULES.map(r2 => <p key={r2.name}><b>{r2.name}.</b> {r2.rule}</p>)}</details>
    </div>
  );
}

function Mtf({ snap, store }: { snap: DeskSnap; store: DeskStore }) {
  const m = snap.mtf;
  useEffect(() => { store.loadMtf(false); }, [store, snap.active.cfg.symbol]);
  return (
    <div className="cd-sec">
      <div className="cd-row-between"><h4>Multi-timeframe D1 → M1</h4><button type="button" className="cd-btn sm" onClick={() => store.loadMtf(true)} disabled={m.status === 'LOADING'}>{m.status === 'LOADING' ? 'Reading…' : 'Refresh'}</button></div>
      <p className="cd-note">The Strategy Builder engine on seven timeframes (H3 built from closed H1 — never H4 or H1 in its place). Strength is the share of weighted evidence pointing one way: not a probability of profit. M1 never overrides higher-timeframe structure.</p>
      {m.status === 'UNAVAILABLE' || m.status === 'ERROR' ? <Empty>{m.error}</Empty> : null}
      {m.status === 'IDLE' || (m.status === 'LOADING' && !m.view) ? <Empty>Reading seven timeframes through the app's history budget…</Empty> : null}
      {m.view ? (
        <>
          <Kv k="Overall" v={m.view.overall.classification} t={tone(m.view.overall.classification)} />
          <Kv k="Coverage" v={`${m.view.overall.coverage} %`} />
          <Kv k="Posture" v={m.view.posture.classification} />
          <table className="cd-table">
            <thead><tr><th>TF</th><th>Dir</th><th>Str.</th><th>Trend</th><th>Last break</th><th>Conf.</th><th>EMA 20/50 strategy</th></tr></thead>
            <tbody>{m.view.rows.map(r => (
              <tr key={r.tf} title={r.note}>
                <td><b>{r.tf}</b></td>
                <td data-tone={tone(r.dir)}>{r.status === 'OK' ? r.dir : r.status}</td>
                <td>{r.strength === null ? 'N/A' : r.strength}</td>
                <td>{r.trend}</td>
                <td>{r.lastBreak ? r.lastBreak.text : 'N/A'}</td>
                <td>{r.confirmation}</td>
                <td title={r.maStrategy?.detail}>{maStrategyText(r.maStrategy)}</td>
              </tr>
            ))}</tbody>
          </table>
          {m.view.overall.htfConflict ? <p className="cd-note warn">{m.view.overall.htfConflict}</p> : null}
          <p className="cd-note">Read {m.at ? ago(m.at, snap.now) : ''} · {m.view.feed} · engine {m.view.engineVersion}</p>
        </>
      ) : null}
    </div>
  );
}

function IntelTab({ snap }: { snap: DeskSnap }) {
  const it = snap.intel;
  if (!it) return <Empty>No candles to read.</Empty>;
  return (
    <div className="cd-sec">
      <div className="cd-row-between"><h4>Chart Intelligence</h4><span className="cd-badge muted">RULES-BASED · NO AI MODEL</span></div>
      <Kv k={`${snap.active.cfg.symbol} · ${TF[snap.active.cfg.tf].short}`} v={it.bias.label} t={it.bias.bull > it.bias.bear ? 'bull' : it.bias.bear > it.bias.bull ? 'bear' : 'neutral'} />
      <p className="cd-note">{it.bias.bull} bullish · {it.bias.bear} bearish · {it.bias.read - it.bias.bull - it.bias.bear} neutral items read. Counting context, not a forecast.</p>
      {it.lines.map((l, k) => <div key={k} className="cd-item" data-tone={l.tone}><div className="cd-item-h"><b>{l.topic}</b></div><div className="cd-item-e">{l.text}</div></div>)}
      {it.caveats.length ? <><h4>Caveats</h4>{it.caveats.map((c, k) => <p key={k} className="cd-note warn">{c}</p>)}</> : null}
      <details className="cd-rules"><summary>Method</summary><p>{it.method}</p></details>
      <p className="cd-disclaimer">{INFORMATIONAL}</p>
    </div>
  );
}

/* ===================================================== bottom panel */
const BOTTOM_LABEL: Record<BottomTab, string> = { volume: 'Volume', rsi: 'RSI', macd: 'MACD', atr: 'ATR', structure: 'Structure', news: 'Economic News', history: 'Historical Data', info: 'Chart Info' };
const OSC: Partial<Record<BottomTab, IndKind>> = { volume: 'VOL', rsi: 'RSI', macd: 'MACD', atr: 'ATR' };
const oscInst: Record<string, IndicatorInst> = {};
function oscOf(kind: IndKind): IndicatorInst { return (oscInst[kind] ??= { ...newIndicator(kind), id: 'bottom-' + kind }); }

export function BottomPanel({ snap, store }: { snap: DeskSnap; store: DeskStore }) {
  const tab = snap.ws.ui.bottomTab;
  const osc = OSC[tab];
  return (
    <section className="cd-bottom" aria-label="Indicator and data panel">
      <div className="cd-tabs" role="tablist">
        {(Object.keys(BOTTOM_LABEL) as BottomTab[]).map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => store.setBottomTab(t)}>{BOTTOM_LABEL[t]}</button>)}
        <button type="button" className="cd-x" title="Collapse panel" aria-label="Collapse bottom panel" onClick={() => store.setUi({ bottom: false })}>⌄</button>
      </div>
      <div className="cd-bottom-body">
        {osc ? <BottomOsc store={store} p={snap.active} kind={osc} /> : tab === 'structure' ? <StructureTable p={snap.active} /> : tab === 'news' ? <NewsTab snap={snap} store={store} /> : tab === 'history' ? <HistoryTab p={snap.active} /> : <InfoTab snap={snap} />}
      </div>
    </section>
  );
}

function BottomOsc({ store, p, kind }: { store: DeskStore; p: PaneView; kind: IndKind }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const wrap = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const inst = oscOf(kind);
  const out = useMemo(() => compute(p.series.bars, inst), [p.series.bars, inst]);
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    return observeSize(el, () => { const r = el.getBoundingClientRect(); setSize({ w: Math.floor(r.width), h: Math.floor(r.height) }); });
  }, []);
  const paint = () => {
    const c = ref.current;
    if (!c || size.w < 10 || size.h < 10) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    if (c.width !== Math.floor(size.w * dpr) || c.height !== Math.floor(size.h * dpr)) { c.width = Math.floor(size.w * dpr); c.height = Math.floor(size.h * dpr); c.style.width = size.w + 'px'; c.style.height = size.h + 'px'; }
    const ctx = c.getContext('2d'); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = p.series.bars.length;
    /* the bottom panel follows the active chart's horizontal view (its plot is as wide as the chart's) */
    const plotW = Math.max(40, size.w - AXIS_W);
    const vp: Viewport = store.viewport(p.index) ?? fitViewport(n, plotW, 120);
    const r = { x: 0, y: 0, w: plotW, h: size.h };
    const { i0, i1 } = visibleRange(vp, r, n);
    ctx.clearRect(0, 0, size.w, size.h);
    if (!n) { ctx.fillStyle = '#9AA4B5'; ctx.font = '12px Inter, system-ui, sans-serif'; ctx.fillText('No candles.', 10, 20); return; }
    drawSub(ctx, r, inst, out, { display: p.display, bars: p.series.bars, formingIndex: p.series.formingIndex, digits: p.inst?.digits ?? 2 }, vp, i0, i1, plotW);
  };
  useEffect(() => { paint(); });
  useEffect(() => store.onView(src => { if (src === p.index) paint(); }));
  void layoutOf;
  return <div className="cd-osc" ref={wrap}><canvas ref={ref} aria-label={`${indLabel(inst)} of ${p.cfg.symbol} ${TF[p.cfg.tf].short}`} /></div>;
}

function StructureTable({ p }: { p: PaneView }) {
  const r = p.smc;
  if (!r || !r.ok) return <Empty>{r?.reason ?? 'No candles.'}</Empty>;
  const rows = [
    ...r.events.map(e => ({ t: e.t, kind: `${e.type} ${e.dir === 'BULLISH' ? '▲' : '▼'}`, level: fmt(e.level), status: e.status, ev: e.evidence, tone: tone(e.dir) })),
    ...r.sweeps.map(w => ({ t: w.t, kind: w.side === 'BUY_SIDE' ? 'Sweep (buy-side)' : 'Sweep (sell-side)', level: fmt(w.level), status: 'CONFIRMED', ev: w.evidence, tone: w.side === 'BUY_SIDE' ? 'bear' : 'bull' }))
  ].sort((a, b) => b.t - a.t).slice(0, 60);
  return (
    <div className="cd-scroll"><table className="cd-table wide"><thead><tr><th>Time</th><th>Event</th><th>Level</th><th>Status</th><th>Evidence</th></tr></thead>
      <tbody>{rows.map((x, k) => <tr key={k}><td>{iso(x.t)}</td><td data-tone={x.tone}>{x.kind}</td><td>{x.level}</td><td>{x.status}</td><td className="cd-ev">{x.ev}</td></tr>)}</tbody></table></div>
  );
}

function NewsTab({ snap, store }: { snap: DeskSnap; store: DeskStore }) {
  const inst = snap.active.inst;
  if (!snap.newsMeta.loaded) return <Empty>Economic calendar not loaded{snap.newsMeta.error ? ` (${snap.newsMeta.error})` : ''}. It loads with the News &amp; Calendar module. <button type="button" className="cd-btn sm" onClick={() => store.nav('news')}>Open News Calendar</button></Empty>;
  const list = snap.news;
  return (
    <div className="cd-scroll">
      <p className="cd-note">Scheduled events for {inst?.currencies.join(' / ') || 'N/A'} ({inst?.id}). Source: {snap.newsMeta.source || 'app calendar'}. Markers on the chart: ◆ news, ● Sniper alert.</p>
      {list.length ? <table className="cd-table wide"><thead><tr><th>Time (UTC)</th><th>Cur.</th><th>Impact</th><th>Event</th></tr></thead>
        <tbody>{list.map(n => <tr key={n.at + n.title} className={n.at < snap.now ? 'past' : ''}><td>{new Date(n.at).toISOString().slice(5, 16).replace('T', ' ')}</td><td>{n.currency}</td><td data-tone={/high/i.test(n.impact) ? 'bear' : /med/i.test(n.impact) ? 'warn' : 'neutral'}>{n.impact}</td><td>{n.title}</td></tr>)}</tbody></table> : <Empty>No scheduled events for these currencies in the loaded calendar.</Empty>}
    </div>
  );
}

function HistoryTab({ p }: { p: PaneView }) {
  const bars = p.series.bars;
  const d = p.inst?.digits ?? 2;
  const rows = bars.slice(-200).map((b, k, arr) => ({ b, forming: p.series.formingIndex >= 0 && k === arr.length - 1 })).reverse();
  const csv = () => {
    const head = 'time_utc,open,high,low,close,volume,state\n';
    const body = bars.map((b: Bar, k: number) => [new Date(b.t * 1000).toISOString(), b.o, b.h, b.l, b.c, typeof b.v === 'number' ? b.v : '', k === p.series.formingIndex ? 'forming' : 'closed'].join(',')).join('\n');
    const blob = new Blob([`# ${p.cfg.symbol} ${p.cfg.tf} — ${p.series.feed}${p.series.derivation ? ' — built: ' + p.series.derivation : ''}\n` + head + body], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${p.cfg.symbol}-${p.cfg.tf}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  if (!bars.length) return <Empty>No candles loaded.</Empty>;
  return (
    <div className="cd-scroll">
      <div className="cd-row-between"><p className="cd-note">Last {rows.length} of {bars.length} candles · {p.series.feed}</p><button type="button" className="cd-btn sm" onClick={csv}>Download CSV</button></div>
      <table className="cd-table wide mono"><thead><tr><th>Open time</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Volume</th><th>State</th></tr></thead>
        <tbody>{rows.map(({ b, forming }) => <tr key={b.t}><td>{iso(b.t)}</td><td>{fmtPrice(b.o, d)}</td><td>{fmtPrice(b.h, d)}</td><td>{fmtPrice(b.l, d)}</td><td data-tone={b.c >= b.o ? 'bull' : 'bear'}>{fmtPrice(b.c, d)}</td><td>{typeof b.v === 'number' ? b.v : 'N/A'}</td><td>{forming ? 'FORMING' : 'closed'}</td></tr>)}</tbody></table>
    </div>
  );
}

function InfoTab({ snap }: { snap: DeskSnap }) {
  const p = snap.active, s = p.series, st = snap.stats;
  return (
    <div className="cd-scroll cd-info">
      <div className="cd-info-col">
        <h4>Series</h4>
        <Kv k="Instrument" v={`${p.cfg.symbol}${p.inst?.appSymbol ? ` (app: ${p.inst.appSymbol})` : ''}`} />
        <Kv k="Source" v={s.source === 'app' ? 'App history path' : s.source === 'mt5' ? 'MT5 bridge' : 'none'} />
        <Kv k="Provider" v={s.feed || 'N/A'} />
        <Kv k="Status" v={s.status} />
        <Kv k="Requested window" v={`${s.requested} candles (cap ${s.source === 'mt5' ? MT5_CAP : APP_CAP} per request)`} />
        <Kv k="Closed / forming" v={`${s.closedCount} / ${s.formingIndex >= 0 ? 1 : 0}`} />
        <Kv k="Rejected rows" v={String(s.rejected)} />
        <Kv k="Volume" v={s.volume === 'REAL' ? 'provider volume' : s.volume === 'TICK' ? 'MT5 tick volume' : 'none sent by provider'} />
        <Kv k="Fetched" v={s.fetchedAt ? `${new Date(s.fetchedAt).toLocaleTimeString()} (${ago(s.fetchedAt, snap.now)})` : 'N/A'} />
        <Kv k="Request latency" v={s.latencyMs !== null ? `${s.latencyMs} ms` : 'N/A'} />
        {s.built ? <><Kv k="Built from" v={`${s.built.from}: ${s.built.complete} complete, ${s.built.shortened} closure-shortened, ${s.built.dropped} incomplete dropped`} /><p className="cd-note">{s.derivation}</p></> : <p className="cd-note">Native provider timeframe.</p>}
      </div>
      <div className="cd-info-col">
        <h4>Data layer</h4>
        <Kv k="Requests (session)" v={String(st.requests)} />
        <Kv k="Cache hits" v={String(st.cacheHits)} />
        <Kv k="De-duplicated" v={String(st.deduped)} />
        <Kv k="Failures" v={String(st.failures)} />
        <Kv k="Budget" v={`${st.budgetUsed} / ${DESK_APP_BUDGET} app requests in the last minute`} />
        <Kv k="Queued" v={String(st.queuedNow)} />
        <Kv k="Avg latency" v={st.avgLatencyMs !== null ? `${st.avgLatencyMs} ms` : 'N/A'} />
        <Kv k="MT5 bridge" v={snap.mt5 ? 'connected' : 'not connected'} />
        <Kv k="Price stream" v={`${snap.feed.status}${snap.feed.lastTickAt ? ` · last tick ${ago(snap.feed.lastTickAt, snap.now)}` : ''}`} />
        <Kv k="Last render" v={snap.renderMs !== null ? `${snap.renderMs} ms` : 'N/A'} />
      </div>
      <div className="cd-info-col">
        <h4>Timeframe rules</h4>
        <p className="cd-note"><b>Hours.</b> {AGG_RULES.hours}</p>
        <p className="cd-note"><b>Week / month.</b> {AGG_RULES.week} {AGG_RULES.month}</p>
        <p className="cd-note">Candles are never interpolated, filled or invented. The forming candle is drawn dashed and never confirms structure.</p>
      </div>
    </div>
  );
}

/* ===================================================== dialogs */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return (
    <div className="cd-modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`cd-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="cd-modal-h"><b>{title}</b><button type="button" className="cd-x" aria-label="Close" onClick={onClose}>✕</button></div>
        <div className="cd-modal-b">{children}</div>
      </div>
    </div>
  );
}

export function IndicatorDialog({ snap, store, onClose }: { snap: DeskSnap; store: DeskStore; onClose: () => void }) {
  const p = snap.active;
  const [tplName, setTplName] = useState('');
  const [q, setQ] = useState('');
  const kinds = (Object.keys(IND_DEFS) as IndKind[]).filter(k => !q || (k + ' ' + IND_DEFS[k].label).toLowerCase().includes(q.toLowerCase()));
  const vol = p.series.volume !== 'NONE';
  return (
    <Modal title={`Indicators · ${p.cfg.symbol} ${TF[p.cfg.tf].short}`} onClose={onClose} wide>
      <div className="cd-ind-grid">
        <div>
          <h4>Add</h4>
          <div className="cd-chips">{PRESETS.map(x => <button key={x.label} type="button" className="cd-chip btn" onClick={() => store.addIndicator(x.kind, x.params, x.color)}>+ {x.label}</button>)}</div>
          <input className="cd-input" placeholder="Search indicators" value={q} onChange={e => setQ(e.target.value)} aria-label="Search indicators" />
          <div className="cd-ind-list">{kinds.map(k => (
            <button key={k} type="button" className="cd-ind-add" onClick={() => store.addIndicator(k)} title={IND_DEFS[k].doc}>
              <b>{IND_DEFS[k].label}</b><span>{IND_DEFS[k].place === 'overlay' ? 'on chart' : 'own pane'}{IND_DEFS[k].needsVolume ? (vol ? ' · uses volume' : ' · needs volume (UNAVAILABLE here)') : ''}</span>
            </button>
          ))}</div>
        </div>
        <div>
          <h4>On this chart ({p.cfg.indicators.length})</h4>
          {p.cfg.indicators.length ? p.cfg.indicators.map(ind => (
            <div key={ind.id} className="cd-ind-row">
              <div className="cd-row-between">
                <label className="cd-check"><input type="checkbox" checked={ind.visible} onChange={e => store.updateIndicator(ind.id, { visible: e.target.checked })} /> <b>{indLabel(ind)}</b></label>
                <span className="cd-row">
                  <input type="color" value={ind.color} aria-label={`Colour of ${indLabel(ind)}`} onChange={e => store.updateIndicator(ind.id, { color: e.target.value })} />
                  <button type="button" className="cd-btn sm ghost" onClick={() => store.removeIndicator(ind.id)} aria-label={`Remove ${indLabel(ind)}`}>Remove</button>
                </span>
              </div>
              <div className="cd-params">{IND_DEFS[ind.kind].params.map(pr => (
                <label key={pr.key}>{pr.label}<input className="cd-input sm" type="number" min={pr.min} max={pr.max} step={pr.step} value={paramOf(ind, pr.key)} onChange={e => store.updateIndicator(ind.id, { params: { [pr.key]: Number(e.target.value) } })} /></label>
              ))}</div>
              {p.overlays.concat(p.subs).find(o => o.inst.id === ind.id)?.out.unavailable ? <p className="cd-note warn">{p.overlays.concat(p.subs).find(o => o.inst.id === ind.id)?.out.unavailable}</p> : null}
            </div>
          )) : <Empty>No indicators. Add one on the left.</Empty>}
          <h4>Templates</h4>
          <div className="cd-row"><input className="cd-input" placeholder="Template name" value={tplName} maxLength={60} onChange={e => setTplName(e.target.value)} aria-label="Template name" /><button type="button" className="cd-btn sm" onClick={() => { store.saveTemplate(tplName); setTplName(''); }}>Save current</button></div>
          {snap.doc.templates.map(t => <div key={t.id} className="cd-row-between cd-tpl"><span><b>{t.name}</b> <span className="cd-note">{t.indicators.map(indLabel).join(', ')}</span></span><span className="cd-row"><button type="button" className="cd-btn sm" onClick={() => store.applyTemplate(t.id)}>Apply</button><button type="button" className="cd-btn sm ghost" onClick={() => store.deleteTemplate(t.id)}>Delete</button></span></div>)}
        </div>
      </div>
    </Modal>
  );
}

export function LayoutDialog({ snap, store, onClose }: { snap: DeskSnap; store: DeskStore; onClose: () => void }) {
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  return (
    <Modal title="Layouts" onClose={onClose}>
      <p className="cd-note">Layouts (grid, instruments, timeframes, indicators, overlays, sync and panel sizes) are saved in this browser, like the app's other settings.</p>
      <div className="cd-row"><input className="cd-input" placeholder="New layout name" value={name} maxLength={60} onChange={e => setName(e.target.value)} aria-label="New layout name" /><button type="button" className="cd-btn sm" onClick={() => { if (store.saveLayoutAs(name)) setName(''); }}>Save current as…</button></div>
      <div className="cd-layouts">{snap.doc.layouts.map(l => (
        <div key={l.id} className={`cd-layout${l.id === snap.doc.current ? ' on' : ''}`}>
          {edit?.id === l.id ? (
            <div className="cd-row"><input className="cd-input" value={edit.name} maxLength={60} onChange={e => setEdit({ id: l.id, name: e.target.value })} aria-label="Layout name" /><button type="button" className="cd-btn sm" onClick={() => { if (store.renameLayout(l.id, edit.name)) setEdit(null); }}>Save</button><button type="button" className="cd-btn sm ghost" onClick={() => setEdit(null)}>Cancel</button></div>
          ) : (
            <div className="cd-row-between">
              <span><b>{l.name}</b> <span className="cd-note">{l.grid === '1' ? '1 chart' : `${l.grid} charts`} · {l.panes[0]?.symbol} · saved {new Date(l.updatedAt).toLocaleString()}</span></span>
              <span className="cd-row">
                {l.id !== snap.doc.current ? <button type="button" className="cd-btn sm" onClick={() => store.restoreLayout(l.id)}>Restore</button> : <span className="cd-badge good">CURRENT</span>}
                <button type="button" className="cd-btn sm ghost" onClick={() => setEdit({ id: l.id, name: l.name })}>Rename</button>
                <button type="button" className="cd-btn sm ghost" onClick={() => store.duplicateLayout(l.id)}>Duplicate</button>
                <button type="button" className="cd-btn sm ghost danger" onClick={() => store.deleteLayout(l.id)} disabled={snap.doc.layouts.length <= 1}>Delete</button>
              </span>
            </div>
          )}
        </div>
      ))}</div>
    </Modal>
  );
}

export function SmcToggles({ snap, store }: { snap: DeskSnap; store: DeskStore }) {
  const p = snap.active;
  return <div className="cd-toggles">{SMC_LAYERS.map(l => <label key={l} className="cd-check"><input type="checkbox" checked={p.cfg.smc[l]} onChange={() => store.toggleSmc(l)} /> {SMC_LABEL[l]}</label>)}</div>;
}
