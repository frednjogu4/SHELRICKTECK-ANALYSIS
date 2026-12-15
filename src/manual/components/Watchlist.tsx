/* Manual Trading Centre — watchlist: search, categories, favourites, live bid/ask/spread. */
import type { ManualStore, ManualSnapshot } from '../store.ts';
import { CATEGORY_ORDER } from '../store.ts';
import type { WatchRow } from '../types.ts';
import { fmtPrice } from '../../command/model.ts';

const TAG: Record<WatchRow['status'], { cls: string; text: string }> = {
  LIVE: { cls: 'live', text: 'LIVE' }, STALE: { cls: 'stale', text: 'STALE' }, CLOSED: { cls: 'closed', text: 'CLOSED' },
  UNAVAILABLE: { cls: '', text: 'NO DATA' }, NOT_OFFERED: { cls: 'bad', text: 'N/A' }, NO_BRIDGE: { cls: '', text: 'MT5 ONLY' }
};

export function spreadText(row: WatchRow): string {
  const { bid, ask } = row.quote;
  if (!bid || !ask || row.quote.source !== 'bridge') return '—';
  const point = row.spec?.point;
  if (point && point > 0) return String(Math.round((ask - bid) / point)) + ' pts';
  return fmtPrice(ask - bid, row.digits);
}

export function Watchlist({ store, snap }: { store: ManualStore; snap: ManualSnapshot }) {
  const cats = ['All', 'Favourites', ...CATEGORY_ORDER] as const;
  return (
    <section className="mtc-card mtc-watch" aria-labelledby="mtcWatchTitle">
      <header><h2 id="mtcWatchTitle">Markets</h2><span className="mute" style={{ fontSize: 11 }}>{snap.rows.filter(r => r.status === 'LIVE').length}/{snap.rows.length} live</span></header>
      <label className="sr-only" htmlFor="mtcSearch">Search markets</label>
      <input id="mtcSearch" className="mcc-input" type="search" placeholder="Search symbol or name" value={snap.filters.search} onChange={e => store.setFilters({ search: e.target.value })} />
      <div className="mtc-cats" role="group" aria-label="Filter by category">
        {cats.map(c => <button key={c} type="button" className={snap.filters.category === c ? 'on' : ''} aria-pressed={snap.filters.category === c} onClick={() => store.setFilters({ category: c })}>{c === 'Favourites' ? '★' : c}</button>)}
      </div>
      {snap.visibleRows.length === 0 ? <div className="mtc-empty">No market matches.</div> : (
        <ul className="mtc-wl" role="listbox" aria-label="Markets" aria-activedescendant={'mtc-wl-' + snap.selected.display}>
          {snap.visibleRows.map(r => {
            const fav = snap.favourites.includes(r.display);
            const tag = TAG[r.status];
            const sel = r.display === snap.selected.display;
            const ch = r.quote.changePct;
            return (
              <li key={r.display} id={'mtc-wl-' + r.display} role="option" aria-selected={sel} className={sel ? 'sel' : ''} tabIndex={0} title={r.detail}
                onClick={() => store.select(r.display)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); store.select(r.display); } }}>
                <button type="button" className={'mtc-star' + (fav ? ' on' : '')} aria-label={(fav ? 'Remove ' : 'Add ') + r.display + (fav ? ' from' : ' to') + ' favourites'} aria-pressed={fav}
                  onClick={e => { e.stopPropagation(); store.toggleFavourite(r.display); }}>{fav ? '★' : '☆'}</button>
                <div style={{ minWidth: 0 }}>
                  <div className="sym">{r.display}<span className={'mtc-tag ' + tag.cls}>{tag.text}</span></div>
                  <div className="sub">{r.category} · spr {spreadText(r)}{ch !== null ? <> · <span className={ch >= 0 ? 'up' : 'down'}>{(ch >= 0 ? '+' : '') + ch.toFixed(2)}%</span></> : null}</div>
                </div>
                <div className="px num">
                  {r.quote.bid ? fmtPrice(r.quote.bid, r.digits) : '—'}
                  <small>{r.quote.source === 'bridge' && r.quote.ask ? fmtPrice(r.quote.ask, r.digits) : r.quote.source === 'feed' ? 'indicative' : ''}</small>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mtc-note">Bid / ask and spread come from your MT5 terminal when the PC bridge is connected. Otherwise the public feed price is shown as indicative only.</p>
    </section>
  );
}
