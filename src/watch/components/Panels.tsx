import { useState, type ReactNode } from 'react';
import type { WatchSnapshot, WatchStore } from '../store.ts';
import { ASSET_TABS, MONITOR_TFS, TAB_LABEL, OPTIONAL_COLS, COL_LABEL } from '../types.ts';
import type { AssetTab, SignalFilter, SortKey } from '../types.ts';
import type { Trend, VolClass } from '../../command/types.ts';
import { px, type WRow } from '../model.ts';
import { ageText, fmtPct, usable } from '../../command/model.ts';
import { Badge, Dot, Empty, Panel, Stamp, cellLabel, cellTone, trendArrow, trendLabel, trendTone, volLabel, volTone, type Tone } from '../../command/components/ui.tsx';
import { Chart, levelsFrom } from '../../command/components/Chart.tsx';
import { DEFAULT_INDICATORS, type ChartIndicators } from '../../command/store.ts';
import { marketBadge, type QuickAction } from './Table.tsx';

/* ------------------------------------------------------------ header */

function feedTone(s: string): Tone { return s === 'live' ? 'good' : s === 'connecting' || s === 'reconnecting' || s === 'stale' ? 'warn' : s === 'idle' ? 'muted' : 'bad'; }
const FEED_LABEL: Readonly<Record<string, string>> = { live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting', stale: 'Stale', unavailable: 'Unavailable', idle: 'Idle' };

function Chip({ k, children, title }: { k: string; children: ReactNode; title?: string }) {
  return <div className="mcc-chip" title={title}><span className="mcc-chip-k">{k}</span><span className="mcc-chip-v">{children}</span></div>;
}

export function Header({ snap, onRefresh, onAdd, onSettings, onLists }: { snap: WatchSnapshot; onRefresh: () => void; onAdd: () => void; onSettings: () => void; onLists: () => void }) {
  const f = snap.feed;
  const last = Math.max(snap.summary.latestTick, snap.broker.lastAt ?? 0);
  return (
    <header className="wlx-header">
      <div className="wlx-title">
        <div className="mcc-eyebrow">SHELRICKTECH · MONITORING</div>
        <h1>WATCHLIST</h1>
        <p>Real-Time Market Monitoring &amp; Instrument Tracking</p>
      </div>
      <div className="wlx-chips">
        <Chip k="Price feed" title={f.detail || 'Public price stream state'}><Dot tone={feedTone(f.status)} />{FEED_LABEL[f.status] ?? f.status}{snap.broker.connected ? <Badge tone="good" title={snap.broker.label}>MT5</Badge> : null}</Chip>
        <Chip k="Last update" title={last ? new Date(last).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'No tick yet'}>{last ? ageText(snap.now - last) + ' ago' : '—'}</Chip>
        <Chip k="Instruments" title={snap.summary.withData + ' with a live price'}>{snap.summary.total}<span className="mcc-mute">· {snap.summary.withData} live</span></Chip>
        <Chip k="Active alerts">{snap.activeAlerts}</Chip>
        <Chip k="List" title={snap.sync.detail}>{snap.list.name}{snap.doc.defaultListId === snap.list.id ? <span className="mcc-mute"> · default</span> : null}</Chip>
      </div>
      <div className="wlx-actions">
        <button type="button" className="mcc-btn sm" onClick={onRefresh} title="Re-read expired analyses and quotes">↻ Refresh</button>
        <button type="button" className="mcc-btn sm primary" onClick={onAdd}>+ Add instrument</button>
        <button type="button" className="mcc-btn sm" onClick={onLists}>Lists</button>
        <button type="button" className="mcc-btn sm" onClick={onSettings} aria-label="Watchlist settings">⚙ Settings</button>
      </div>
    </header>
  );
}

/* ------------------------------------------------------------ summary */

export function Summary({ snap, store, onAlerts }: { snap: WatchSnapshot; store: WatchStore; onAlerts: () => void }) {
  const s = snap.summary;
  const tm = s.topMover;
  const read = s.trendRead;
  return (
    <div className="wlx-summary" role="group" aria-label="Summary">
      <button type="button" className="wlx-kpi" onClick={() => store.setFilters({ trend: 'ALL', vol: 'ALL', signal: 'ALL', tab: 'ALL', query: '' })}>
        <span>Total instruments</span><b>{s.total}</b><small>{s.withData} with a live price</small>
      </button>
      <button type="button" className="wlx-kpi" onClick={() => store.setFilters({ trend: snap.filters.trend === 'BULLISH' ? 'ALL' : 'BULLISH' })} aria-pressed={snap.filters.trend === 'BULLISH'}>
        <span>Bullish</span><b className="up">{read ? s.bullish : '—'}</b><small>{read ? 'of ' + read + ' with a D1/H4/H1 reading' : 'Waiting for analyses'}</small>
      </button>
      <button type="button" className="wlx-kpi" onClick={() => store.setFilters({ trend: snap.filters.trend === 'BEARISH' ? 'ALL' : 'BEARISH' })} aria-pressed={snap.filters.trend === 'BEARISH'}>
        <span>Bearish</span><b className="down">{read ? s.bearish : '—'}</b><small>{read ? 'of ' + read + ' with a D1/H4/H1 reading' : 'Waiting for analyses'}</small>
      </button>
      <button type="button" className="wlx-kpi" onClick={onAlerts}>
        <span>Active alerts</span><b>{s.activeAlerts}</b><small>{snap.doc.alerts.length - s.activeAlerts} paused</small>
      </button>
      <button type="button" className="wlx-kpi" onClick={() => tm && store.select(tm.display)} disabled={!tm}>
        <span>Top mover</span>
        <b className={tm && (tm.change ?? 0) > 0 ? 'up' : tm ? 'down' : ''}>{tm ? tm.display + ' ' + fmtPct(tm.change) : '—'}</b>
        <small>{tm ? 'Largest daily move in this list' : 'Needs daily figures'}</small>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------ toolbar */

const TRENDS: readonly ('ALL' | Trend)[] = ['ALL', 'BULLISH', 'BEARISH', 'SIDEWAYS'];
const VOLS: readonly ('ALL' | VolClass)[] = ['ALL', 'HIGH', 'MODERATE', 'LOW'];
const SIGS: readonly SignalFilter[] = ['ALL', 'BUY', 'SELL', 'WAIT', 'OTHER'];

export function Toolbar({ snap, store }: { snap: WatchSnapshot; store: WatchStore }) {
  const f = snap.filters;
  const count = (t: AssetTab) => (t === 'ALL' ? snap.rows.length : snap.rows.filter(r => r.inst.asset === t).length);
  const sortKeys: readonly SortKey[] = ['list', 'symbol', ...OPTIONAL_COLS.filter(c => c !== 'spark')];
  return (
    <div className="wlx-toolbar">
      <div className="wlx-listpick">
        <label className="sr-only" htmlFor="wlxList">Watchlist</label>
        <select id="wlxList" className="wlx-select" value={snap.list.id} onChange={e => store.selectList(e.target.value)}>
          {snap.doc.lists.map(l => <option key={l.id} value={l.id}>{l.name} ({l.symbols.length}){snap.doc.defaultListId === l.id ? ' ★' : ''}</option>)}
        </select>
      </div>
      <div className="wlx-tabs" role="tablist" aria-label="Asset class">
        {ASSET_TABS.map(t => (
          <button key={t} type="button" role="tab" aria-selected={f.tab === t} className={'wlx-tab' + (f.tab === t ? ' on' : '')} onClick={() => store.setFilters({ tab: t })}>
            {t === 'ALL' ? 'All' : TAB_LABEL[t]}<small>{count(t)}</small>
          </button>
        ))}
      </div>
      <div className="wlx-filters">
        <label className="sr-only" htmlFor="wlxSearch">Search the list</label>
        <input id="wlxSearch" className="mcc-input wlx-search" type="search" placeholder="Search symbol, name, class, broker…" value={f.query} maxLength={32} onChange={e => store.setFilters({ query: e.target.value })} />
        <select className="wlx-select" aria-label="Trend filter" value={f.trend} onChange={e => store.setFilters({ trend: e.target.value as 'ALL' | Trend })}>
          {TRENDS.map(t => <option key={t} value={t}>{t === 'ALL' ? 'Any trend' : trendLabel(t)}</option>)}
        </select>
        <select className="wlx-select" aria-label="Volatility filter" value={f.vol} onChange={e => store.setFilters({ vol: e.target.value as 'ALL' | VolClass })}>
          {VOLS.map(v => <option key={v} value={v}>{v === 'ALL' ? 'Any volatility' : volLabel(v) + ' volatility'}</option>)}
        </select>
        <select className="wlx-select" aria-label="Signal filter" value={f.signal} onChange={e => store.setFilters({ signal: e.target.value as SignalFilter })}>
          {SIGS.map(v => <option key={v} value={v}>{v === 'ALL' ? 'Any signal' : v === 'OTHER' ? 'No signal / stale' : v}</option>)}
        </select>
        <select className="wlx-select" aria-label="Sort by" value={snap.doc.settings.sort.key} onChange={e => store.setSort(e.target.value as SortKey)}>
          {sortKeys.map(k => <option key={k} value={k}>Sort: {k === 'list' ? 'List order' : k === 'symbol' ? 'Symbol' : COL_LABEL[k as keyof typeof COL_LABEL]}</option>)}
        </select>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ movers */

function MoverList({ title, rows, value, store }: { title: string; rows: readonly WRow[]; value: (r: WRow) => ReactNode; store: WatchStore }) {
  return (
    <div className="wlx-mover">
      <h3>{title}</h3>
      {rows.length ? <ol>{rows.map(r => <li key={r.display}><button type="button" onClick={() => store.select(r.display)}><b>{r.display}</b><span>{value(r)}</span></button></li>)}</ol>
        : <p className="mcc-note">Not enough data yet.</p>}
    </div>
  );
}

export function Movers({ snap, store }: { snap: WatchSnapshot; store: WatchStore }) {
  const m = snap.movers;
  return (
    <Panel id="wlxMovers" title="Market movers" sub={'Within ' + snap.list.name}>
      <div className="wlx-movers">
        <MoverList title="Top gainers" rows={m.gainers} store={store} value={r => <span className="up">{fmtPct(r.change)}</span>} />
        <MoverList title="Top losers" rows={m.losers} store={store} value={r => <span className="down">{fmtPct(r.change)}</span>} />
        <MoverList title="Highest volatility" rows={m.volatile} store={store} value={r => <span>ATR {r.atrPct?.toFixed(2)}%</span>} />
        <MoverList title="Strongest trends" rows={m.trends} store={store} value={r => <span className={r.base.trend === 'BULLISH' ? 'up' : 'down'}>{trendArrow(r.base.trend)} {r.strength?.agree}/{r.strength?.read}{r.strength?.emaAtr !== null && r.strength?.emaAtr !== undefined ? ' · ' + r.strength.emaAtr.toFixed(1) + '×ATR' : ''}</span>} />
      </div>
      <p className="mcc-note">Gainers / losers: daily change. Volatility: ATR 14 as % of price (H1). Trend strength: D1 / H4 / H1 agreement, then distance of the H1 close from EMA 50 in ATRs.</p>
    </Panel>
  );
}

/* ------------------------------------------------------------ multi-timeframe monitor */

export function Monitor({ snap, store }: { snap: WatchSnapshot; store: WatchStore }) {
  const [open, setOpen] = useState(true);
  return (
    <Panel id="wlxMtf" title="Multi-timeframe monitor" sub="M5 · M15 · H1 · H4 · D1" right={<button type="button" className="mcc-link" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'}</button>}>
      {!open ? null : snap.monitor.length ? (
        <div className="wlx-tablewrap">
          <table className="wlx-mtx">
            <thead><tr><th scope="col">Instrument</th>{MONITOR_TFS.map(tf => <th key={tf} scope="col">{tf}</th>)}<th scope="col">Alignment</th></tr></thead>
            <tbody>
              {snap.monitor.map(m => (
                <tr key={m.display}>
                  <td><button type="button" className="mcc-link" onClick={() => store.select(m.display)}>{m.display}</button></td>
                  {m.cells.map((c, i) => <td key={i}><span className={'mcc-cell ' + cellTone(c)} title={MONITOR_TFS[i] + ': ' + cellLabel(c)} role="img" aria-label={MONITOR_TFS[i] + ' ' + cellLabel(c)}>{c === 'BULLISH' ? '▲' : c === 'BEARISH' ? '▼' : c === 'CONFLICT' ? '!' : c === 'NEUTRAL' ? '–' : c === 'LOADING' ? '…' : '·'}</span></td>)}
                  <td className={'al ' + (m.align.dir === 'BULLISH' ? 'up' : m.align.dir === 'BEARISH' ? 'down' : '')}>{m.align.label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty title="No instruments in view" />}
      {open ? <>
        <div className="mcc-legend"><span><i className="mcc-cell bull" />Bullish</span><span><i className="mcc-cell bear" />Bearish</span><span><i className="mcc-cell neutral" />Neutral</span><span><i className="mcc-cell conflict" />Conflicting (trend vs signal vote)</span><span><i className="mcc-cell na" />No data</span></div>
        <p className="mcc-note">{snap.monitorNote}</p>
      </> : null}
    </Panel>
  );
}

/* ------------------------------------------------------------ detail */

function KV({ k, v, sub, cls }: { k: string; v: ReactNode; sub?: ReactNode; cls?: string }) {
  return <div><span>{k}</span><b className={cls}>{v}</b>{sub ? <small>{sub}</small> : null}</div>;
}

export function Detail({ snap, store, onAction, onClose }: { snap: WatchSnapshot; store: WatchStore; onAction: (a: QuickAction, display: string) => void; onClose: () => void }) {
  const [ind, setInd] = useState<ChartIndicators>({ ...DEFAULT_INDICATORS, macd: false, volume: false, trendline: false });
  const r = snap.selected, f = snap.detail;
  if (!r || !f) return null;
  const d = store.digits(r.display);
  const a = f.analysis;
  const price = r.last;
  const rel = (v: number | null) => (v === null || price === null ? '' : price > v ? ' · price above' : price < v ? ' · price below' : '');
  const live = !!r.inst.symbol;
  const alerts = snap.alerts.filter(x => x.rule.display === r.display);
  const avail = store.availability(r.inst, r.brokerSymbol);
  return (
    <aside className="mcc-panel wlx-detail" aria-label={r.display + ' details'}>
      <div className="mcc-panel-body">
        <div className="wlx-dhead">
          <div>
            <h2>{r.display} {marketBadge(r)}</h2>
            <div className="mcc-mute">{r.inst.name} · {r.inst.asset}</div>
            <div className="mcc-row" style={{ marginTop: 4 }}>
              <Badge tone={avail.tone}>{avail.availability}</Badge>
              {r.inst.symbol ? <Badge tone="muted" title="App symbol">{r.inst.symbol}</Badge> : null}
              {store.sniperWatched(r.display) ? <Badge tone="gold">Sniper watch</Badge> : null}
            </div>
          </div>
          <div className="mcc-row">
            <button type="button" className={'mcc-star' + (r.favourite ? ' on' : '')} aria-pressed={r.favourite} aria-label={r.favourite ? 'Remove from Favourites' : 'Add to Favourites'} onClick={() => store.toggleFavourite(r.display)}>{r.favourite ? '★' : '☆'}</button>
            <button type="button" className="wlx-iconbtn" onClick={onClose} aria-label="Close details">✕</button>
          </div>
        </div>

        <div className="wlx-dprice">
          <KV k="Bid" v={px(r.bid, d)} />
          <KV k="Ask" v={px(r.ask, d)} />
          <KV k="Spread" v={r.spreadPts !== null ? r.spreadPts + ' pts' : '—'} />
          <KV k={r.quoteSource === 'MT5' ? 'Last (mid)' : 'Last'} v={px(r.last, d)} />
          <KV k="Change" v={fmtPct(r.change)} cls={r.change === null ? '' : r.change > 0 ? 'up' : r.change < 0 ? 'down' : ''} />
          <KV k="Day range" v={r.low !== null && r.high !== null ? px(r.low, d) + ' – ' + px(r.high, d) : '—'} />
        </div>
        <p className="mcc-note" style={{ marginTop: 0 }}>{r.quoteSource === 'MT5' ? 'MT5 broker quote ' + (r.brokerSymbol ?? '') : r.quoteSource === 'FEED' ? 'Two-sided quote from the bridge pump' : 'Public stream: last price only (bid / ask need the MT5 bridge)'} · {r.lastAt ? <Stamp at={r.lastAt} prefix="Tick" /> : 'no tick yet'} · {r.dailyBasis}</p>

        {snap.chart ? <Chart chart={snap.chart} digits={d} indicators={ind} levels={levelsFrom(r.base.reading, r.base.signal)} livePrice={r.fresh ? r.last : null} liveAt={r.lastAt}
          onTf={tf => store.setChartTf(tf)} onToggle={p => setInd(cur => ({ ...cur, ...p }))} /> : null}

        <h3 className="mcc-h3">Technicals · {snap.chartTf === 'W1' ? 'D1 (weekly chart shown)' : f.tf}</h3>
        {usable(a) ? (
          <div className="wlx-kv">
            <KV k="RSI 14" v={f.rsi !== null ? f.rsi.toFixed(1) : '—'} sub={f.rsi === null ? '' : f.rsi >= 70 ? 'Overbought zone' : f.rsi <= 30 ? 'Oversold zone' : 'Neutral zone'} cls={f.rsi === null ? '' : f.rsi >= 70 ? 'down' : f.rsi <= 30 ? 'up' : ''} />
            <KV k="ATR 14" v={px(f.atr, d)} sub={f.atr !== null && price ? ((f.atr / price) * 100).toFixed(2) + '% of price' : ''} />
            <KV k="EMA 20" v={px(f.ema20, d)} sub={rel(f.ema20)} />
            <KV k="EMA 50" v={px(f.ema50, d)} sub={rel(f.ema50)} />
            <KV k="EMA 200" v={px(f.ema200, d)} sub={f.ema200 === null ? 'Needs 200 closed candles' : rel(f.ema200)} />
            <KV k="MACD (12,26,9)" v={f.macd && f.macd.line !== null ? f.macd.line.toPrecision(4) : '—'} sub={f.macd ? 'Signal ' + (f.macd.signal !== null ? f.macd.signal.toPrecision(4) : '—') + ' · Hist ' + (f.macd.histogram !== null ? f.macd.histogram.toPrecision(3) : '—') : ''} />
            <KV k="Bollinger (20,2)" v={f.bb && f.bb.mid !== null ? px(f.bb.mid, d) : '—'} sub={f.bb ? 'Upper ' + px(f.bb.upper, d) + ' · Lower ' + px(f.bb.lower, d) : ''} />
            <KV k="Momentum" v={f.momentum.label} sub={f.momentum.detail} />
            <KV k="Volume" v={f.volume.label} sub={f.volume.detail} />
          </div>
        ) : <Empty title={live ? (snap.chart?.state === 'loading' ? 'Reading candles…' : 'No analysis for this timeframe') : 'No candle provider'}>{live ? (snap.chart?.detail ? snap.chart.detail : 'The analyzer has not returned this timeframe yet.') : r.inst.unavailableReason}</Empty>}

        <h3 className="mcc-h3">Structure</h3>
        <div className="wlx-kv">
          <KV k="Trend (D1/H4/H1)" v={r.base.trend === 'UNKNOWN' ? '—' : <Badge tone={trendTone(r.base.trend)}>{trendArrow(r.base.trend)} {trendLabel(r.base.trend)}</Badge>} sub={r.base.trendDetail} />
          <KV k="Volatility" v={r.base.vol === 'UNKNOWN' ? '—' : <Badge tone={volTone(r.base.vol)}>{volLabel(r.base.vol)}</Badge>} sub={r.base.volRatio !== null ? 'ATR ×' + r.base.volRatio.toFixed(2) + ' its average' : ''} />
          <KV k="Market structure" v={f.structure} />
          <KV k="Engine signal" v={<span className={'wlx-sig ' + (r.base.signal === 'BUY' ? 'buy' : r.base.signal === 'SELL' ? 'sell' : r.base.signal === 'WAIT' ? 'wait' : '')}>{r.base.signal}</span>} sub={r.base.signalDetail} />
          <KV k="Support" v={f.support.length ? f.support.map(v => px(v, d)).join(' · ') : '—'} />
          <KV k="Resistance" v={f.resistance.length ? f.resistance.map(v => px(v, d)).join(' · ') : '—'} />
        </div>
        <div className="mcc-row" style={{ marginTop: 8, alignItems: 'center' }} aria-label="Multi-timeframe direction">
          {MONITOR_TFS.map((tf, i) => { const c = f.monitor.cells[i] ?? 'UNAVAILABLE'; return <span key={tf} className="mcc-row" style={{ gap: 3, alignItems: 'center' }}><span className={'mcc-cell ' + cellTone(c)} title={tf + ': ' + cellLabel(c)}>{tf}</span></span>; })}
          <span className="mcc-mute">{f.monitor.align.label}</span>
        </div>

        <h3 className="mcc-h3">Quick actions</h3>
        <div className="wlx-qa">
          <button type="button" className="mcc-btn sm" disabled={!live && !r.inst.tv} onClick={() => onAction('chart', r.display)}>Chart</button>
          <button type="button" className="mcc-btn sm" disabled={!live} onClick={() => onAction('scanner', r.display)}>Market Scanner</button>
          <button type="button" className="mcc-btn sm" disabled={!live} onClick={() => onAction('signals', r.display)}>Signal Analyzer</button>
          <button type="button" className="mcc-btn sm" disabled={!live} onClick={() => onAction('analysis', r.display)}>Analysis</button>
          <button type="button" className="mcc-btn sm" onClick={() => onAction('alert', r.display)}>+ Create alert</button>
          <button type="button" className="mcc-btn sm" disabled={!live} onClick={() => onAction('manual', r.display)} title="Opens the Manual Trading Centre with this instrument. Nothing is sent.">Manual Trading · prepare</button>
          <button type="button" className="mcc-btn sm" disabled={!live} onClick={() => onAction('sniper', r.display)}>Sniper Alerts</button>
          {r.inst.asset === 'Metals' ? <button type="button" className="mcc-btn sm" onClick={() => onAction('gold', r.display)}>Gold monitor</button> : null}
        </div>

        <h3 className="mcc-h3">Alerts on {r.display}</h3>
        {alerts.length ? <ul className="wlx-hist" style={{ color: 'inherit' }}>{alerts.map(x => <li key={x.rule.id}>{x.text} · <span className="mcc-mute">{x.rule.active ? x.runtime.status : 'Paused'}{x.rule.history.length ? ' · fired ' + x.rule.history.length + '×' : ''}</span></li>)}</ul>
          : <p className="mcc-note">No alerts yet.</p>}
      </div>
    </aside>
  );
}

