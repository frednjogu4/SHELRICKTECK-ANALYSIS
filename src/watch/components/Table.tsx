import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { WatchSnapshot, WatchStore } from '../store.ts';
import type { ColKey, SortKey, WatchlistDef } from '../types.ts';
import { COL_LABEL, OPTIONAL_COLS } from '../types.ts';
import type { WRow } from '../model.ts';
import { px } from '../model.ts';
import { fmtPct } from '../../command/model.ts';
import { Badge, Empty, Skeleton, trendArrow, trendLabel, trendTone, volLabel, volTone } from '../../command/components/ui.tsx';

export type QuickAction = 'chart' | 'scanner' | 'signals' | 'analysis' | 'alert' | 'manual' | 'sniper' | 'gold';

/** 48 closed H1 closes of the instrument (the H1 analysis the row already uses). */
export function Sparkline({ values, w = 84, h = 22 }: { values: readonly number[] | null; w?: number; h?: number }) {
  if (!values || values.length < 2) return <span className="mcc-mute" title="Needs closed H1 candles">—</span>;
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => ((i / (values.length - 1)) * (w - 2) + 1).toFixed(1) + ',' + (h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)).join(' ');
  const up = (values[values.length - 1] as number) >= (values[0] as number);
  return (
    <svg className="wlx-spark" width={w} height={h} viewBox={'0 0 ' + w + ' ' + h} role="img" aria-label={'Last 48 hours ' + (up ? 'up' : 'down')}>
      <polyline points={pts} fill="none" stroke={up ? 'var(--mcc-bull)' : 'var(--mcc-bear)'} strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

const DEFAULT_W: Readonly<Record<ColKey | 'symbol', number>> = { symbol: 150, spark: 96, bid: 92, ask: 92, spread: 72, last: 92, change: 78, high: 92, low: 92, trend: 98, rsi: 60, vol: 92, signal: 82 };
const NUMERIC: ReadonlySet<ColKey> = new Set(['bid', 'ask', 'spread', 'last', 'change', 'high', 'low', 'rsi']);

function signalClass(s: string): string { return s === 'BUY' ? 'buy' : s === 'SELL' ? 'sell' : s === 'WAIT' ? 'wait' : ''; }

export function marketBadge(r: WRow): ReactNode {
  switch (r.market) {
    case 'OPEN': return null;
    case 'CLOSED': return <Badge tone="muted" title={r.marketDetail}>Closed</Badge>;
    case 'STALE': return <Badge tone="warn" title={r.marketDetail}>Stale</Badge>;
    case 'NO QUOTE': return <Badge tone="muted" title={r.marketDetail}>No quote</Badge>;
    case 'NO PROVIDER': return <Badge tone="bad" title={r.marketDetail}>No provider</Badge>;
    case 'BROKER DISABLED': return <Badge tone="bad" title={r.marketDetail}>Disabled</Badge>;
  }
}

interface MenuProps {
  readonly row: WRow; readonly store: WatchStore; readonly lists: readonly WatchlistDef[]; readonly listId: string;
  readonly onAction: (a: QuickAction, display: string) => void; readonly onClose: () => void;
}

export function RowMenu({ row, store, lists, listId, onAction, onClose }: MenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const first = ref.current?.querySelector('button:not(:disabled)') as HTMLButtonElement | null;
    first?.focus();
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [onClose]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const btns = Array.from(ref.current?.querySelectorAll('button:not(:disabled)') ?? []) as HTMLButtonElement[];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    btns[(i + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length]?.focus();
  };
  const d = row.display;
  const live = !!row.inst.symbol;
  const go = (a: QuickAction) => { onAction(a, d); onClose(); };
  const cur = lists.find(l => l.id === listId);
  const idx = cur ? cur.symbols.indexOf(d) : -1;
  const others = lists.filter(l => l.id !== listId);
  return (
    <div className="wlx-menu" role="menu" aria-label={'Actions for ' + d} ref={ref} onKeyDown={key} onClick={e => e.stopPropagation()}>
      <span className="k">Open in</span>
      <button type="button" role="menuitem" onClick={() => go('chart')} disabled={!live && !row.inst.tv}>Chart</button>
      <button type="button" role="menuitem" onClick={() => go('scanner')} disabled={!live}>Market Scanner</button>
      <button type="button" role="menuitem" onClick={() => go('signals')} disabled={!live}>Signal Analyzer</button>
      <button type="button" role="menuitem" onClick={() => go('analysis')} disabled={!live}>Analysis (market state)</button>
      <button type="button" role="menuitem" onClick={() => go('manual')} disabled={!live} title="Prepares the ticket only; nothing is sent">Manual Trading · prepare</button>
      <button type="button" role="menuitem" onClick={() => go('sniper')} disabled={!live}>Sniper Alerts</button>
      {row.inst.asset === 'Metals' ? <button type="button" role="menuitem" onClick={() => go('gold')}>Gold monitor</button> : null}
      <hr />
      <button type="button" role="menuitem" onClick={() => go('alert')}>Create alert…</button>
      <button type="button" role="menuitem" onClick={() => { store.toggleFavourite(d); onClose(); }}>{row.favourite ? 'Remove from Favourites' : 'Add to Favourites'}</button>
      {others.length ? <span className="k">Add to another list</span> : null}
      {others.slice(0, 8).map(l => (
        <button key={l.id} type="button" role="menuitem" disabled={l.symbols.includes(d)} onClick={() => { store.addToList(l.id, d); onClose(); }}>
          {l.symbols.includes(d) ? '✓ ' : '+ '}{l.name}
        </button>
      ))}
      {cur && idx >= 0 ? <>
        <hr />
        <button type="button" role="menuitem" disabled={idx <= 0} onClick={() => { store.moveInList(listId, d, -1); onClose(); }}>Move up</button>
        <button type="button" role="menuitem" disabled={idx >= cur.symbols.length - 1} onClick={() => { store.moveInList(listId, d, 1); onClose(); }}>Move down</button>
        <button type="button" role="menuitem" onClick={() => { store.removeFromList(listId, d); onClose(); }}>Remove from {cur.name}</button>
      </> : null}
    </div>
  );
}

interface TableProps { readonly snap: WatchSnapshot; readonly store: WatchStore; readonly onAction: (a: QuickAction, display: string) => void; readonly onAdd: () => void }

export function WatchTable({ snap, store, onAction, onAdd }: TableProps) {
  const s = snap.doc.settings;
  const [menu, setMenu] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ col: ColKey | 'symbol'; x: number; w: number } | null>(null);
  const [liveW, setLiveW] = useState<{ col: ColKey | 'symbol'; w: number } | null>(null);
  const prev = useRef(new Map<string, number>());
  const dirs = useRef(new Map<string, 'up' | 'down'>());
  /* Price-change flash: compare with the last rendered price of the same symbol only. */
  for (const r of snap.rows) {
    const p = prev.current.get(r.display);
    if (r.last !== null && p !== undefined && r.last !== p) dirs.current.set(r.display, r.last > p ? 'up' : 'down');
    if (r.last !== null) prev.current.set(r.display, r.last);
  }
  const cols = OPTIONAL_COLS.filter(c => s.columns[c] && (c !== 'spark' || s.sparklines));
  const width = (c: ColKey | 'symbol') => (liveW && liveW.col === c ? liveW.w : s.widths[c] ?? DEFAULT_W[c]);

  const startResize = (c: ColKey | 'symbol') => (e: RPointerEvent<HTMLSpanElement>) => {
    e.preventDefault(); e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ col: c, x: e.clientX, w: width(c) });
  };
  const moveResize = (e: RPointerEvent<HTMLSpanElement>) => { if (drag) setLiveW({ col: drag.col, w: Math.max(40, Math.min(400, drag.w + e.clientX - drag.x)) }); };
  const endResize = () => { if (drag && liveW) store.setWidth(drag.col, liveW.w); setDrag(null); setLiveW(null); };
  const keyResize = (c: ColKey | 'symbol') => (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); store.setWidth(c, width(c) + (e.key === 'ArrowRight' ? 10 : -10)); }
  };

  const th = (key: SortKey, label: string, col: ColKey | 'symbol' | null, numeric = false) => {
    const on = s.sort.key === key;
    return (
      <th key={key} className={'wlx-th' + (numeric ? ' num' : '')} scope="col" aria-sort={on ? (s.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => store.setSort(key)} title={'Sort by ' + label}>{label}{on ? <span className="arr">{s.sort.dir === 'asc' ? '▲' : '▼'}</span> : null}</button>
        {col ? <span className={'wlx-resize' + (drag?.col === col ? ' on' : '')} role="separator" aria-orientation="vertical" aria-label={'Resize ' + label + ' column'} tabIndex={0}
          onPointerDown={startResize(col)} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onKeyDown={keyResize(col)} /> : null}
      </th>
    );
  };

  const cell = (r: WRow, c: ColKey): ReactNode => {
    const d = store.digits(r.display);
    switch (c) {
      case 'spark': return <td key={c}><Sparkline values={r.spark} /></td>;
      case 'bid': return <td key={c} className="num" title={r.quoteSource === 'MT5' ? 'MT5 bid · ' + r.brokerSymbol : r.quoteSource === 'FEED' ? 'Bridge bid' : 'Bid / ask need the MT5 bridge on the PC. The public stream supplies a last price only.'}>{px(r.bid, d)}</td>;
      case 'ask': return <td key={c} className="num">{px(r.ask, d)}</td>;
      case 'spread': return <td key={c} className="num" title={r.spread !== null ? 'Ask − bid = ' + px(r.spread, d) : 'Needs a two-sided broker quote'}>{r.spreadPts !== null ? r.spreadPts.toFixed(r.spreadPts < 10 ? 1 : 0) : '—'}</td>;
      case 'last': return <td key={c} className={'num ' + (dirs.current.get(r.display) === 'up' ? 'wlx-tick-up' : dirs.current.get(r.display) === 'down' ? 'wlx-tick-down' : '')} title={r.lastAt ? 'Tick ' + new Date(r.lastAt).toISOString().slice(11, 19) + ' UTC' : 'No tick yet'}>{px(r.last, d)}</td>;
      case 'change': return <td key={c} className={'num ' + (r.change === null ? '' : r.change > 0 ? 'up' : r.change < 0 ? 'down' : '')} title={r.dailyBasis}>{fmtPct(r.change)}</td>;
      case 'high': return <td key={c} className="num" title={r.dailyBasis}>{px(r.high, d)}</td>;
      case 'low': return <td key={c} className="num" title={r.dailyBasis}>{px(r.low, d)}</td>;
      case 'trend': return <td key={c} title={r.base.trendDetail}>{r.base.trend === 'UNKNOWN' ? <span className="mcc-mute">{r.base.loading ? '…' : '—'}</span> : <Badge tone={trendTone(r.base.trend)}>{trendArrow(r.base.trend)} {trendLabel(r.base.trend)}</Badge>}</td>;
      case 'rsi': return <td key={c} className={'num ' + (r.base.rsi === null ? '' : r.base.rsi >= 70 ? 'down' : r.base.rsi <= 30 ? 'up' : '')} title="RSI 14 on closed H1 candles">{r.base.rsi === null ? '—' : r.base.rsi.toFixed(1)}</td>;
      case 'vol': return <td key={c} title={r.base.volRatio !== null ? 'ATR 14 vs its 50-bar average: ×' + r.base.volRatio.toFixed(2) + (r.atrPct !== null ? ' · ATR ' + r.atrPct.toFixed(2) + '% of price' : '') : 'Needs closed candles'}>{r.base.vol === 'UNKNOWN' ? <span className="mcc-mute">—</span> : <Badge tone={volTone(r.base.vol)}>{volLabel(r.base.vol)}</Badge>}</td>;
      case 'signal': return <td key={c} title={r.base.signalDetail}>{signalClass(r.base.signal) ? <span className={'wlx-sig ' + signalClass(r.base.signal)}>{r.base.signal}</span> : <span className="mcc-mute" aria-label={'No signal: ' + r.base.signal}>—</span>}</td>;
    }
  };

  if (!snap.list.symbols.length) {
    return <Empty title={snap.list.name + ' is empty'}>Add instruments with <button type="button" className="mcc-link" onClick={onAdd}>Add instrument</button>.</Empty>;
  }
  const anyData = snap.rows.some(r => r.last !== null || r.base.trend !== 'UNKNOWN');
  return (
    <>
      <div className="wlx-tablewrap" role="region" aria-label="Watchlist table" tabIndex={0}>
        <table className="wlx-table">
          <colgroup>
            <col style={{ width: 34 }} />
            <col style={{ width: width('symbol') }} />
            {cols.map(c => <col key={c} style={{ width: width(c) }} />)}
            <col style={{ width: 70 }} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="wlx-th" aria-label="Favourite">★</th>
              {th('symbol', 'Symbol', 'symbol')}
              {cols.map(c => th(c, COL_LABEL[c], c, NUMERIC.has(c)))}
              <th scope="col" className="wlx-th">Action</th>
            </tr>
          </thead>
          <tbody>
            {snap.view.map(r => (
              <tr key={r.display} className={'wlx-row' + (snap.selected?.display === r.display ? ' sel' : '')} tabIndex={0}
                aria-selected={snap.selected?.display === r.display}
                onClick={() => store.select(r.display)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); store.select(r.display); } }}>
                <td onClick={e => e.stopPropagation()}>
                  <button type="button" className={'mcc-star' + (r.favourite ? ' on' : '')} aria-pressed={r.favourite} aria-label={(r.favourite ? 'Remove ' : 'Add ') + r.display + (r.favourite ? ' from' : ' to') + ' Favourites'} onClick={() => store.toggleFavourite(r.display)}>{r.favourite ? '★' : '☆'}</button>
                </td>
                <td className="wlx-sym">
                  <b>{r.display}<span className="flags">{marketBadge(r)}{r.alerts ? <Badge tone="gold" title={r.alerts + ' active alert(s)'}>{r.alerts} alert{r.alerts === 1 ? '' : 's'}</Badge> : null}</span></b>
                  <small title={r.inst.name}>{r.brokerSymbol && r.brokerSymbol !== r.display ? r.brokerSymbol + ' · ' : ''}{r.inst.name}</small>
                </td>
                {cols.map(c => cell(r, c))}
                <td className="wlx-actcell" onClick={e => e.stopPropagation()}>
                  <button type="button" className="wlx-iconbtn" aria-haspopup="menu" aria-expanded={menu === r.display} aria-label={'Actions for ' + r.display} onClick={() => setMenu(menu === r.display ? null : r.display)}>⋯</button>
                  {menu === r.display ? <RowMenu row={r} store={store} lists={snap.doc.lists} listId={snap.list.id} onAction={onAction} onClose={() => setMenu(null)} /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!snap.view.length ? <Empty title="No instrument matches the filters">Clear the search or the filters to see the whole list.</Empty> : null}
      {!anyData && snap.loadingAnalyses ? <Skeleton lines={3} /> : null}
      <div className="wlx-foot">
        <span>Bid / Ask / Spread: MT5 bridge (PC). Spread in broker points.</span>
        <span>Change / High / Low: {snap.broker.connected ? 'broker day statistics when supplied, else ' : ''}closed H1 candles vs the previous UTC daily close.</span>
        <span>Trend: D1 / H4 / H1 rule. RSI 14: H1. Volatility: ATR 14 vs its average.</span>
        <span>Signal: the engine scan (not recomputed here).</span>
      </div>
    </>
  );
}
