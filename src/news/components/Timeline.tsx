/* H. Timeline: the next 60 minutes, 3, 6 and 24 hours, and the scheduled high-volatility periods. */
import type { NewsStore, NewsSnapshot } from '../store.ts';
import { BEFORE_MIN, AFTER_MIN } from '../store.ts';
import { clock, dateText } from '../time.ts';
import { Empty, Skeleton } from '../../command/components/ui.tsx';
import { Countdown, DemoTag, ImpactLabel } from './bits.tsx';

export function Timeline({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const z = snap.settings.timezone;
  if (!snap.base.data && snap.base.loading) return <Skeleton lines={6} />;
  if (!snap.base.data) return <Empty title="Calendar not loaded">{snap.base.error ?? 'The timeline is built from the calendar once it has been read.'}</Empty>;
  return (
    <>
      <div className="nix-notes">
        <p>Upcoming scheduled releases by time to release. {snap.synced ? 'Countdowns use this device\'s clock, which agrees with the server.' : 'Countdowns are hidden: this device\'s clock has not been verified against the server.'}</p>
      </div>
      <div className="nix-tl">
        {snap.timeline.map(b => (
          <section key={b.id} className="nix-tl-col" aria-labelledby={'tl-' + b.id}>
            <h3 id={'tl-' + b.id}>{b.label} <span className="t2">({b.events.length})</span></h3>
            {b.events.length ? b.events.slice(0, 25).map(e => (
              <button key={e.id} type="button" className={'nix-tl-item ' + e.impact} onClick={() => store.select(e.id)}>
                <b><DemoTag on={e.demo} />{e.currency} {e.title}</b>
                <span>{dateText(e.at, z)} {clock(e.at, z, snap.settings.hour12)} · <Countdown at={e.at} snap={snap} /> · <ImpactLabel impact={e.impact} /></span>
              </button>
            )) : <p className="t2" style={{ fontSize: 12, margin: 0 }}>Nothing scheduled.</p>}
          </section>
        ))}
      </div>
      <h3 className="mcc-h3">Scheduled high-volatility periods (next 24 h)</h3>
      {snap.windows.length ? (
        <div className="nix-vol">
          {snap.windows.map(w => (
            <div key={w.from}>
              <b>{clock(w.from, z, snap.settings.hour12)} – {clock(w.until, z, snap.settings.hour12)}</b> {dateText(w.from, z)} · {w.currencies.join(', ')} · {w.events.map(e => e.title).join('; ')}
            </div>
          ))}
        </div>
      ) : <p className="t2" style={{ fontSize: 12.5 }}>No high-impact release in the next 24 hours of the loaded calendar.</p>}
      <p className="mcc-note">A period runs from {BEFORE_MIN} minutes before to {AFTER_MIN} minutes after each high-impact release (the app's stand-aside rule); touching periods are joined. Higher volatility is expected at scheduled releases — its direction is not known in advance.</p>
    </>
  );
}
