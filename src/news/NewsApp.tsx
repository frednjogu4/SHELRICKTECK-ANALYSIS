/* News & Economic Intelligence — the page. */
import { useCallback, useSyncExternalStore, type KeyboardEvent } from 'react';
import type { NewsStore, NewsSnapshot } from './store.ts';
import { TABS, type Loadable, type Tab } from './types.ts';
import { clock, currentSession, dateText, zoneLabel, ago } from './time.ts';
import { DEMO_NOTE } from './demo.ts';
import { Dot, type Tone } from '../command/components/ui.tsx';
import { Boundary } from './components/bits.tsx';
import { CalendarFilters, CalendarNotes, CalendarTable } from './components/Calendar.tsx';
import { EventDetail } from './components/Detail.tsx';
import { NewsFeed } from './components/Feed.tsx';
import { CentralBanks } from './components/Banks.tsx';
import { MarketImpact } from './components/Impact.tsx';
import { Timeline } from './components/Timeline.tsx';
import { History } from './components/History.tsx';
import { AlertsCentre, SettingsPanel } from './components/Settings.tsx';

function connTone(l: Loadable<unknown>, stale: boolean): { tone: Tone; text: string } {
  if (l.loading && !l.data) return { tone: 'info', text: 'Connecting…' };
  if (!l.data) return l.error ? { tone: 'bad', text: 'Unavailable' } : { tone: 'muted', text: 'Not read yet' };
  if (l.error) return { tone: 'warn', text: 'Last good copy' };
  if (stale) return { tone: 'warn', text: 'Stale' };
  return { tone: 'good', text: l.loading ? 'Refreshing…' : 'Connected' };
}

function Header({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const z = snap.settings.timezone;
  const cal = connTone(snap.base, snap.calendarStale);
  const feed = connTone(snap.feed, snap.feedStale);
  const busy = snap.base.loading || snap.feed.loading;
  return (
    <header className="nix-header">
      <div className="nix-title">
        <h1>NEWS &amp; ECONOMIC CALENDAR</h1>
        <p>Scheduled releases, central banks and headlines from named sources. Informational only — no trading actions.</p>
      </div>
      <div className="nix-chips" aria-live="off">
        <div className="nix-chip"><span className="k">{zoneLabel(z, snap.now)}</span><span className="v">{clock(snap.now, z, snap.settings.hour12, true)}</span><span className="s">{dateText(snap.now, z, true)}{z !== 'UTC' ? ' · UTC ' + clock(snap.now, 'UTC') : ''}</span></div>
        <div className="nix-chip"><span className="k">Session</span><span className="v">{currentSession(snap.now)}</span><span className="s">{snap.synced ? 'Clock verified' : snap.skew === null ? 'Clock not yet verified' : 'Device clock off by ' + Math.round(snap.skew / 1000) + ' s'}</span></div>
        <div className="nix-chip"><span className="k">Calendar</span><span className="v"><Dot tone={cal.tone} />{cal.text}</span><span className="s">{snap.base.data ? 'Updated ' + ago(snap.base.data.fetched_at, snap.now) : snap.base.error ?? '—'}</span></div>
        <div className="nix-chip"><span className="k">News</span><span className="v"><Dot tone={feed.tone} />{feed.text}</span><span className="s">{snap.feed.data ? 'Updated ' + ago(snap.feed.data.fetched_at, snap.now) : snap.feed.error ?? '—'}</span></div>
      </div>
      <div className="nix-actions">
        <button type="button" className="mcc-btn primary" id="nixRefresh" onClick={() => store.refresh(true)} disabled={busy}>{busy ? 'Refreshing…' : 'Refresh'}</button>
        <button type="button" className="mcc-btn" onClick={() => store.setTab('settings')}>Settings</button>
      </div>
    </header>
  );
}

function SummaryCards({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const s = snap.summary;
  const v = (n: number | null) => (n === null ? '—' : String(n));
  const cards: { id: Parameters<NewsStore['openSummary']>[0]; label: string; value: string; note: string; tone: string }[] = [
    { id: 'today', label: "Today's events", value: v(s.today), note: 'in the calendar, your time zone', tone: 'info' },
    { id: 'high', label: 'High impact today', value: v(s.highToday), note: 'provider rating', tone: 'bad' },
    { id: 'upcoming', label: 'Upcoming 24 h', value: v(s.upcoming24h), note: 'scheduled releases', tone: 'gold' },
    { id: 'released', label: 'Recently released', value: v(s.released6h), note: s.releasedNote, tone: 'good' },
    { id: 'headlines', label: 'Important headlines', value: v(s.headlines), note: 'official or central-bank reporting, 24 h', tone: 'info' },
    { id: 'volatility', label: 'Volatility periods', value: v(s.volWindows), note: 'around high-impact releases, rest of today', tone: 'warn' }
  ];
  return (
    <div className="nix-summary" role="group" aria-label="Summary">
      {cards.map(c => (
        <button key={c.id} type="button" className={'nix-card t-' + c.tone} onClick={() => store.openSummary(c.id)} aria-label={c.label + ': ' + c.value + '. Open the filtered view.'}>
          <span className="k">{c.label}</span><span className="v">{c.value}</span><span className="n">{c.value === '—' ? 'not loaded — unknown' : c.note}</span>
        </button>
      ))}
    </div>
  );
}

export function NewsApp({ store, measured }: { store: NewsStore; measured: () => string }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const onTabKey = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.findIndex(t => t.id === snap.tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]!;
    store.setTab(next.id);
    document.getElementById('nix-tab-' + next.id)?.focus();
  }, [snap.tab, store]);
  const count = (t: Tab): string => t === 'calendar' ? String(snap.calendarRows.length) : t === 'news' ? String(snap.feedRows.length) : t === 'alerts' && snap.settings.alerts.enabled ? 'on' : '';
  return (
    <div className="mcc nix" data-demo={snap.demo ? '1' : '0'}>
      <Boundary name="Header"><Header store={store} snap={snap} /></Boundary>
      {snap.demo ? <div className="nix-demo" role="status">{DEMO_NOTE} <button type="button" className="mcc-link" onClick={() => store.updateSettings({ demo: false })}>Switch to live data</button></div> : null}
      {snap.flash ? <div className={'nix-flash t-' + snap.flash.tone} role="status"><span>{snap.flash.text}</span></div> : null}
      <Boundary name="Summary"><SummaryCards store={store} snap={snap} /></Boundary>
      <div className="nix-tabs" role="tablist" aria-label="News sections" onKeyDown={onTabKey}>
        {TABS.map(t => <button key={t.id} id={'nix-tab-' + t.id} type="button" role="tab" aria-selected={snap.tab === t.id} aria-controls="nix-panel" tabIndex={snap.tab === t.id ? 0 : -1} onClick={() => store.setTab(t.id)}>{t.label}{count(t.id) ? <span className="cnt">{count(t.id)}</span> : null}</button>)}
      </div>
      <section className="mcc-panel" id="nix-panel" role="tabpanel" aria-labelledby={'nix-tab-' + snap.tab}>
        <div className="mcc-panel-body">
          <Boundary name={TABS.find(t => t.id === snap.tab)?.label ?? 'Section'}>
            {snap.tab === 'calendar' ? <><CalendarFilters store={store} snap={snap} /><CalendarNotes snap={snap} /><CalendarTable store={store} snap={snap} /></>
              : snap.tab === 'news' ? <NewsFeed store={store} snap={snap} />
              : snap.tab === 'banks' ? <CentralBanks store={store} snap={snap} />
              : snap.tab === 'impact' ? <MarketImpact store={store} snap={snap} measured={measured()} />
              : snap.tab === 'timeline' ? <Timeline store={store} snap={snap} />
              : snap.tab === 'history' ? <History store={store} snap={snap} />
              : snap.tab === 'alerts' ? <AlertsCentre store={store} snap={snap} />
              : <SettingsPanel store={store} snap={snap} />}
          </Boundary>
        </div>
      </section>
      <Boundary name="Event details"><EventDetail store={store} snap={snap} /></Boundary>
    </div>
  );
}
