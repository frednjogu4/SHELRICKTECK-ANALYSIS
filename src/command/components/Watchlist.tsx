import { memo } from 'react';
import type { WatchFilters, WatchRow } from '../model.ts';
import { filterRows, fmtPct, fmtPrice } from '../model.ts';
import { CATEGORIES } from '../types.ts';
import { eatClock } from '../sessions.ts';
import { Badge, trendArrow, trendLabel, trendTone, volLabel, volTone } from './ui.tsx';

const SIG_TONE: Readonly<Record<string, 'good' | 'bad' | 'muted' | 'warn'>> = { BUY: 'good', SELL: 'bad', WAIT: 'muted', STALE: 'warn', 'NO DATA': 'muted', SCANNING: 'muted', 'NO PROVIDER': 'muted' };
const DATA_TONE: Readonly<Record<string, 'good' | 'bad' | 'muted' | 'warn'>> = { LIVE: 'good', STALE: 'warn', LOADING: 'muted', UNAVAILABLE: 'muted', UNSUPPORTED: 'muted', PROVIDER_ERROR: 'bad' };

const Row = memo(function Row({ r, selected, onSelect, onPin, onAnalyse }: { r: WatchRow; selected: boolean; onSelect: (s: string) => void; onPin: (s: string) => void; onAnalyse: (s: string) => void }) {
  const sym = r.inst.symbol;
  const d = r.inst.digits;
  const h1 = r.tfs.H1;
  const atr = h1 && typeof h1.atr === 'number' ? h1.atr : null;
  const ch = r.daily.change;
  return (
    <tr className={(selected ? 'sel ' : '') + (sym ? '' : 'nodata')} data-symbol={r.inst.display} aria-selected={selected}
      onClick={() => sym && onSelect(sym)}>
      <td className="c-fav">
        {sym ? <button type="button" className={'mcc-star' + (r.favourite ? ' on' : '')} aria-pressed={r.favourite} aria-label={(r.favourite ? 'Remove ' : 'Add ') + r.inst.display + (r.favourite ? ' from' : ' to') + ' favourites'}
          onClick={e => { e.stopPropagation(); onPin(sym); }}>{r.favourite ? '★' : '☆'}</button> : null}
      </td>
      <th scope="row" className="c-sym"><b>{r.inst.display}</b><small>{r.inst.name}</small></th>
      <td className="c-num c-price" title={r.quote.at ? 'Tick at ' + eatClock(r.quote.at, true) + ' EAT' : 'No live tick'}>
        <span className={r.quoteFresh ? '' : 'stale'}>{r.quote.price !== null ? fmtPrice(r.quote.price, d) : '—'}</span>
      </td>
      <td className="c-num c-bid" title={r.quote.bid === null ? 'This feed supplies one price, not bid / ask' : ''}>{fmtPrice(r.quote.bid, d)}</td>
      <td className="c-num c-ask" title={r.quote.ask === null ? 'This feed supplies one price, not bid / ask' : ''}>{fmtPrice(r.quote.ask, d)}</td>
      <td className={'c-num c-chg ' + (ch === null ? '' : ch > 0 ? 'up' : ch < 0 ? 'down' : '')} title={r.daily.basis}>{fmtPct(ch)}</td>
      <td className="c-trend" title={r.trendDetail}>{r.loading && r.trend === 'UNKNOWN' ? <span className="mcc-mute">…</span> : <Badge tone={trendTone(r.trend)}>{trendArrow(r.trend)} {trendLabel(r.trend)}</Badge>}</td>
      <td className={'c-num c-rsi ' + (r.rsi === null ? '' : r.rsi >= 70 ? 'hot' : r.rsi <= 30 ? 'cold' : '')} title="RSI 14 on H1">{r.rsi === null ? '—' : r.rsi.toFixed(1)}</td>
      <td className="c-vol" title={r.volRatio !== null ? 'H1 ATR / median true range = ' + r.volRatio.toFixed(2) : 'Not yet analysed'}>
        <Badge tone={volTone(r.vol)}>{volLabel(r.vol)}</Badge><small>{atr !== null ? fmtPrice(atr, d) : ''}</small>
      </td>
      <td className="c-sig" title={r.signalDetail}><Badge tone={SIG_TONE[r.signal] ?? 'muted'}>{r.signal}</Badge></td>
      <td className="c-data" title={r.dataDetail}><Badge tone={DATA_TONE[r.dataStatus] ?? 'muted'}>{r.dataStatus}</Badge></td>
      <td className="c-act">
        {sym ? <button type="button" className="mcc-link" onClick={e => { e.stopPropagation(); onAnalyse(sym); }} aria-label={'Open the Signal Analyzer for ' + r.inst.display}>Analyse</button> : <small className="mcc-mute">{r.inst.unavailableReason}</small>}
      </td>
    </tr>
  );
});

export function Watchlist({ rows, filters, selected, onFilters, onReset, onSelect, onPin, onAnalyse }: {
  rows: readonly WatchRow[]; filters: WatchFilters; selected: string; onFilters: (p: Partial<WatchFilters>) => void; onReset: () => void;
  onSelect: (s: string) => void; onPin: (s: string) => void; onAnalyse: (s: string) => void;
}) {
  const list = filterRows(rows, filters);
  const groups = filters.sort === 'default' ? CATEGORIES.map(c => ({ c, rows: list.filter(r => r.inst.category === c) })).filter(g => g.rows.length) : [{ c: null, rows: list }];
  const sortBtn = (key: 'change' | 'volatility', label: string) => {
    const on = filters.sort === key;
    return <button type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => onFilters(on ? { dir: filters.dir === 'desc' ? 'asc' : 'desc' } : { sort: key, dir: 'desc' })}>{label}{on ? (filters.dir === 'desc' ? ' ↓' : ' ↑') : ''}</button>;
  };
  return (
    <div className="mcc-watch">
      <div className="mcc-watch-tools">
        <input type="search" className="mcc-input" placeholder="Search symbol…" aria-label="Search the watchlist" value={filters.query} onChange={e => onFilters({ query: e.target.value })} />
        <select className="mcc-input" aria-label="Asset class" value={filters.category} onChange={e => onFilters({ category: e.target.value as WatchFilters['category'] })}>
          <option value="ALL">All assets</option>
          <option value="FAVOURITES">★ Favourites</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="mcc-input" aria-label="Trend" value={filters.trend} onChange={e => onFilters({ trend: e.target.value as WatchFilters['trend'] })}>
          <option value="ALL">Any trend</option><option value="BULLISH">Bullish</option><option value="BEARISH">Bearish</option><option value="SIDEWAYS">Sideways</option>
        </select>
        <select className="mcc-input" aria-label="Volatility" value={filters.vol} onChange={e => onFilters({ vol: e.target.value as WatchFilters['vol'] })}>
          <option value="ALL">Any volatility</option><option value="HIGH">High</option><option value="MODERATE">Moderate</option><option value="LOW">Low</option>
        </select>
        <div className="mcc-seg" role="group" aria-label="Sort">
          {sortBtn('change', 'Change')}{sortBtn('volatility', 'Volatility')}
          {filters.sort !== 'default' ? <button type="button" onClick={() => onFilters({ sort: 'default' })}>Grouped</button> : null}
        </div>
      </div>
      <div className="mcc-table-wrap">
        <table className="mcc-table" aria-label="Watchlist">
          <thead>
            <tr>
              <th scope="col" className="c-fav"><span className="sr-only">Favourite</span></th>
              <th scope="col" className="c-sym">Symbol</th><th scope="col" className="c-num c-price">Price</th>
              <th scope="col" className="c-num c-bid">Bid</th><th scope="col" className="c-num c-ask">Ask</th>
              <th scope="col" className="c-num c-chg">Change %</th><th scope="col" className="c-trend">Trend</th>
              <th scope="col" className="c-num c-rsi">RSI</th><th scope="col" className="c-vol">Volatility (ATR)</th>
              <th scope="col" className="c-sig">Signal</th><th scope="col" className="c-data">Data</th><th scope="col" className="c-act"><span className="sr-only">Action</span></th>
            </tr>
          </thead>
          {groups.map(g => (
            <tbody key={g.c ?? 'all'}>
              {g.c ? <tr className="grp"><th colSpan={12} scope="rowgroup">{g.c}</th></tr> : null}
              {g.rows.map(r => <Row key={r.inst.display} r={r} selected={r.inst.symbol === selected} onSelect={onSelect} onPin={onPin} onAnalyse={onAnalyse} />)}
            </tbody>
          ))}
        </table>
        {!list.length ? (
          <div className="mcc-empty" role="status"><b>No market matches these filters.</b><button type="button" className="mcc-link" onClick={onReset}>Clear filters</button></div>
        ) : null}
      </div>
      <p className="mcc-note">Change % is measured from the previous UTC daily close (H1 candles). Price is the last live tick; markets without a public feed show their provider state instead. Trend = D1/H4/H1 majority. Signal = the engine's current reading. Data = that market's provider state (live tick, freshness and last verified analysis); hover for the source and timestamps behind it.</p>
    </div>
  );
}
