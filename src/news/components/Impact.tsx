/* G. Market impact: which scheduled releases concern each market, and how — relationships, never a predicted direction. */
import type { NewsStore, NewsSnapshot } from '../store.ts';
import type { NewsEvent } from '../types.ts';
import { MARKETS, marketLinks, indicatorFor, type MarketDef, type Sensitivity } from '../reference.ts';
import { clock, dateText } from '../time.ts';
import { Empty } from '../../command/components/ui.tsx';
import { Countdown, DemoTag, ImpactLabel } from './bits.tsx';

export interface MarketExposure { readonly market: MarketDef; readonly items: readonly { e: NewsEvent; sensitivity: Sensitivity; relationship: string }[] }
/** The upcoming Medium/High releases (next 7 days) that concern each market, nearest first. */
export function exposures(events: readonly NewsEvent[], now: number): MarketExposure[] {
  const up = events.filter(e => !e.allDay && e.at > now && e.at - now <= 7 * 86400000 && (e.impact === 'High' || e.impact === 'Medium')).sort((a, b) => a.at - b.at);
  return MARKETS.map(m => ({
    market: m,
    items: up.flatMap(e => marketLinks(e).filter(l => l.market.id === m.id).map(l => ({ e, sensitivity: l.sensitivity, relationship: l.relationship })))
  }));
}

export function MarketImpact({ store, snap, measured }: { store: NewsStore; snap: NewsSnapshot; measured: string }) {
  const z = snap.settings.timezone;
  if (!snap.base.data) return <Empty title="Calendar not loaded">{snap.base.error ?? 'Market relationships are listed for scheduled releases once the calendar has been read.'}</Empty>;
  const ex = exposures(snap.events, snap.now);
  return (
    <>
      <div className="nix-notes">
        <p>Which scheduled releases bear on each market, and through what economic channel. <b>Direct</b>: the release's currency prices the market. <b>Indirect</b>: the market reacts through rate or growth expectations. This is a general relationship, not a forecast — reactions vary and can run either way.</p>
      </div>
      <div className="nix-grid">
        {ex.map(({ market, items }) => {
          const warn = market.symbol ? store.standAside(market.symbol) : null;
          const next = items[0];
          const info = next ? indicatorFor(next.e) : null;
          return (
            <article key={market.id} className="nix-box" aria-labelledby={'mk-' + market.id}>
              <h3 id={'mk-' + market.id}>{market.label}</h3>
              {warn ? <div className="nix-flash t-warn" role="note"><span><b>Stand-aside warning</b> (Sniper / Signal Analyzer rule): {warn}</span></div> : null}
              {items.length ? (
                <>
                  <div className="sub">Upcoming releases that concern it ({items.length} in the next 7 days)</div>
                  <ul>
                    {items.slice(0, 4).map(({ e, sensitivity }) => (
                      <li key={e.id}><button type="button" className="mcc-link" onClick={() => store.select(e.id)}><DemoTag on={e.demo} />{e.currency} {e.title}</button> <ImpactLabel impact={e.impact} /> <span className="t2">· {sensitivity} · {dateText(e.at, z)} {clock(e.at, z, snap.settings.hour12)} · <Countdown at={e.at} snap={snap} /></span></li>
                    ))}
                  </ul>
                  <div className="sub"><b>Relationship:</b> {next!.relationship}</div>
                  {info ? <div className="sub"><b>Hypothetical scenario</b> (general relationship, not a prediction): {info.aboveForecast}</div> : null}
                </>
              ) : <div className="sub">No Medium or High impact release that concerns this market is scheduled in the loaded calendar for the next 7 days.</div>}
              <div className="sub"><b>Historical behaviour:</b> {market.id === 'XAU' ? measured : 'The app has no measured history of this market around releases; nothing is assumed.'}</div>
              {market.symbol ? (
                <div className="mcc-row" style={{ fontSize: 12 }}>
                  <button type="button" className="mcc-link" onClick={() => store.nav('chart', market.symbol)}>Chart</button>
                  <button type="button" className="mcc-link" onClick={() => store.nav('scanner', market.symbol)}>Scanner</button>
                  <button type="button" className="mcc-link" onClick={() => store.nav('signals', market.symbol)}>Signal Analyzer</button>
                  <button type="button" className="mcc-link" onClick={() => store.nav('sniper', market.symbol)}>Sniper</button>
                </div>
              ) : <div className="sub t2">{market.id === 'OIL' ? 'Crude oil has no live price feed in this app.' : 'Shown as a currency reference; open its pairs above.'}</div>}
            </article>
          );
        })}
      </div>
    </>
  );
}
