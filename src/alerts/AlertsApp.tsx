/* Sniper Alert Centre — the page. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import type { AlertStore, AlertSnapshot } from './store.ts';
import { DEFAULT_FILTERS, priorityAlert, summarize, type Filters, type StatusFilter, type ViewCtx } from './model.ts';
import { INFORMATIONAL } from './types.ts';
import { Dot, type Tone } from '../command/components/ui.tsx';
import { Boundary, ago, timeText, useNow, utcText } from './components/bits.tsx';
import { PriorityPanel } from './components/Priority.tsx';
import { AlertFeed } from './components/Feed.tsx';
import { AlertDetail } from './components/Detail.tsx';
import { NotificationCentre } from './components/Notifications.tsx';
import { HistoryAnalytics } from './components/History.tsx';

export type Tab = 'feed' | 'history' | 'notifications';
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'feed', label: 'Alert feed' },
  { id: 'history', label: 'History & analytics' },
  { id: 'notifications', label: 'Notification centre' }
];

export function engineView(s: AlertSnapshot, hosted: boolean): { tone: Tone; text: string; detail: string } {
  if (s.demo) return { tone: 'warn', text: 'DEMONSTRATION', detail: 'Sample engine — live engines hidden' };
  const d = s.durable;
  if (hosted || d.state === 'HOSTED') return { tone: 'muted', text: 'UNAVAILABLE', detail: 'Durable engine not provided by the hosted deployment' };
  switch (d.state) {
    case 'CONNECTED': return d.phase === 'CLOCK_UNSAFE' || d.reason === 'SIGNAL_STORAGE_OR_WORKER_FAILURE' ? { tone: 'bad', text: 'FAULT', detail: d.phase + ' · ' + (d.reason ?? '') } : { tone: 'good', text: 'CONNECTED', detail: 'Phase ' + (d.phase ?? '—') + (d.lastCycleAt ? ' · cycle ' + timeText(d.lastCycleAt) : '') };
    case 'CONNECTING': case 'IDLE': return { tone: 'info', text: 'CONNECTING', detail: d.detail };
    case 'RECONNECTING': return { tone: 'warn', text: 'RECONNECTING', detail: d.detail };
    default: return { tone: 'bad', text: 'UNAVAILABLE', detail: d.detail };
  }
}

export function feedView(s: AlertSnapshot): { tone: Tone; text: string; detail: string } {
  if (s.demo) return { tone: 'warn', text: 'STALE (SAMPLE)', detail: 'Sample: no tick for 4 minutes' };
  const h = s.health;
  if (!h) return { tone: 'muted', text: 'UNKNOWN', detail: 'Health not read yet' };
  const age = h.feed.lastTickAt ? s.checkedAt - h.feed.lastTickAt : null;
  if (h.feed.status === 'live' && age !== null && age < 30_000) return { tone: 'good', text: 'LIVE', detail: 'Last valid tick ' + Math.max(0, Math.round(age / 1000)) + ' s ago' };
  const map: Record<string, [Tone, string]> = { live: ['warn', 'STALE'], stale: ['warn', 'STALE'], reconnecting: ['warn', 'RECONNECTING'], connecting: ['info', 'CONNECTING'], unavailable: ['bad', 'UNAVAILABLE'], disabled: ['muted', 'DISABLED'], stopped: ['muted', 'STOPPED'], idle: ['muted', 'NOT STARTED'] };
  const [tone, text] = map[h.feed.status] ?? ['muted', h.feed.status.toUpperCase()];
  return { tone, text, detail: h.feed.lastTickAt ? 'Last valid tick ' + ago(h.feed.lastTickAt, s.checkedAt) : (h.feed.detail || 'No valid tick received') };
}

function Header({ store, snap, now, onTab }: { store: AlertStore; snap: AlertSnapshot; now: number; onTab: (t: Tab) => void }) {
  const eng = engineView(snap, store.hosted());
  const feed = feedView(snap);
  const mon = snap.health?.monitor;
  const lastScan = Math.max(snap.lastScanAt || 0, snap.demo ? 0 : snap.durable.lastCycleAt ?? 0) || null;
  const ch = snap.prefs.channels;
  const channels = [ch.inApp ? 'In-app' : '', ch.browser ? 'Browser' + (snap.permission !== 'granted' ? ' (' + (snap.permission === 'unsupported' ? 'unsupported' : 'not permitted') + ')' : '') : '', ch.sound ? 'Sound' : ''].filter(Boolean).join(' · ') || 'All channels off';
  const [busy, setBusy] = useState(false);
  return (
    <header className="nix-header">
      <div className="nix-title">
        <h1>SNIPER ALERT CENTRE</h1>
        <p>Traceable alerts from the authorised Sniper engines. {INFORMATIONAL}</p>
      </div>
      <div className="nix-chips" aria-live="off">
        <div className="nix-chip"><span className="k">Local time</span><span className="v">{timeText(now)}</span><span className="s">{new Date(now).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} · {utcText(now).slice(11, 16)} UTC</span></div>
        <div className="nix-chip"><span className="k">Session</span><span className="v">{store.session(now)}</span><span className="s">Forex session by UTC hour</span></div>
        <div className="nix-chip" title={eng.detail}><span className="k">Alert engine</span><span className="v"><Dot tone={eng.tone} />{eng.text}</span><span className="s">{snap.demo ? eng.detail : 'Sniper monitor ' + (mon?.on ? 'ON' : 'OFF') + ' · ' + eng.detail}</span></div>
        <div className="nix-chip" title={feed.detail}><span className="k">Market data</span><span className="v"><Dot tone={feed.tone} />{feed.text}</span><span className="s">{feed.detail}</span></div>
        <div className="nix-chip"><span className="k">Last scan</span><span className="v">{lastScan ? timeText(lastScan) : '—'}</span><span className="s">{lastScan ? ago(lastScan, now) : snap.demo ? 'sample' : 'no scan recorded yet'}</span></div>
        <div className="nix-chip"><span className="k">Last alert</span><span className="v">{snap.lastAlertAt ? timeText(snap.lastAlertAt) : '—'}</span><span className="s">{snap.lastAlertAt ? ago(snap.lastAlertAt, now) : 'none yet'}</span></div>
        <button type="button" className="nix-chip sac-chipbtn" onClick={() => onTab('notifications')} style={{ textAlign: 'left', cursor: 'pointer', color: 'inherit', font: 'inherit' }}><span className="k">Notifications</span><span className="v">{channels}</span><span className="s">Open notification settings</span></button>
      </div>
      <div className="nix-actions">
        <button type="button" className="mcc-btn primary" id="sacRefresh" disabled={busy} onClick={() => { setBusy(true); store.tick(); void store.refreshServer().finally(() => setBusy(false)); }}>{busy ? 'Refreshing…' : 'Refresh'}</button>
      </div>
    </header>
  );
}

function SummaryCards({ snap, ctx, onPick }: { snap: AlertSnapshot; ctx: ViewCtx; onPick: (s: StatusFilter) => void }) {
  const s = summarize(snap.alerts, ctx);
  const cards: Array<{ id: StatusFilter; label: string; value: number; note: string; tone: string }> = [
    { id: 'all', label: 'Total alerts', value: s.total, note: 'in this device ledger (archived excluded)', tone: 'info' },
    { id: 'new', label: 'New alerts', value: s.fresh, note: 'not yet opened, still current', tone: 'gold' },
    { id: 'active', label: 'Active signals', value: s.active, note: 'confirmed and within their lifetime', tone: 'good' },
    { id: 'developing', label: 'Developing setups', value: s.developing, note: 'direction read, not confirmed', tone: 'gold' },
    { id: 'expired', label: 'Expired', value: s.expired, note: 'lifetime ended — never fresh', tone: 'muted' },
    { id: 'warnings', label: 'System warnings', value: s.warnings, note: 'active health conditions', tone: s.warnings ? 'bad' : 'info' }
  ];
  return (
    <div className="nix-summary" role="group" aria-label="Alert summary">
      {cards.map(c => (
        <button key={c.id} type="button" className={'nix-card t-' + c.tone} data-sac-card={c.id} onClick={() => onPick(c.id)} aria-label={c.label + ': ' + c.value + '. Show these alerts.'}>
          <span className="k">{c.label}</span><span className="v">{c.value}</span><span className="n">{c.note}</span>
        </button>
      ))}
    </div>
  );
}

function Engines({ store, snap, now }: { store: AlertStore; snap: AlertSnapshot; now: number }) {
  const eng = engineView(snap, store.hosted());
  const feed = feedView(snap);
  const h = snap.health;
  const d = snap.durable;
  const brokerUp = h && (h.broker.transport === 'CONNECTED' || h.broker.transport === 'connected');
  return (
    <section className="sac-engines" aria-label="Alert sources and health">
      <h3>Sources &amp; health</h3>
      <div className="sac-eng"><b><Dot tone={eng.tone} />Durable engine</b><span>{eng.text}</span><small>{snap.demo ? 'Hidden in demo mode.' : d.state === 'HOSTED' ? 'Runs on the PC / Render server only.' : (d.stats ? d.stats.total + ' signals stored · ' + d.stats.revisions + ' revisions · ' : '') + 'closed-candle breakout strategy; publishes no confidence score.'}{!snap.demo && d.counters ? ' Duplicates refused since start: ' + d.counters.duplicatesPrevented + '.' : ''}</small></div>
      <div className="sac-eng"><b><Dot tone={snap.demo ? 'warn' : h?.monitor.on ? 'good' : 'muted'} />Sniper monitor</b><span>{snap.demo ? 'SAMPLE' : h?.monitor.on ? 'ON · read-only' : 'OFF'}</span><small>{snap.demo ? '' : h ? h.monitor.watched.length + ' selected market(s) · confirmation filter ≥ ' + h.monitor.minConfidence + '% · ' + (snap.lastScanAt ? 'last scan ' + ago(snap.lastScanAt, now) : 'no scan yet') : '—'}{!snap.demo && h && !h.monitor.on ? ' — start monitoring under Monitored markets below.' : ''}</small></div>
      <div className="sac-eng"><b><Dot tone={feed.tone} />Market data</b><span>{feed.text}</span><small>{feed.detail}</small></div>
      <div className="sac-eng"><b><Dot tone={snap.demo ? 'muted' : brokerUp ? 'good' : 'muted'} />Broker bridge</b><span>{snap.demo ? '—' : h ? (brokerUp ? 'CONNECTED' : h.broker.transport.toUpperCase().replace(/_/g, ' ')) : '—'}</span><small>Read for prices and spreads only. This centre has no order access.</small></div>
      <div className="sac-eng"><b><Dot tone={snap.demo ? 'muted' : h?.calendar.loaded ? (h.calendar.error ? 'warn' : 'good') : 'muted'} />Economic calendar</b><span>{snap.demo ? '—' : h?.calendar.loaded ? 'LOADED' : 'NOT LOADED'}</span><small>{!snap.demo && h?.calendar.fetchedAt ? 'Read ' + ago(h.calendar.fetchedAt, now) : ''}{!snap.demo && h?.calendar.error ? ' · ' + h.calendar.error : ''}</small></div>
      <p className="sac-notice">Duplicates refused on this device: {snap.counters.duplicatesPrevented} · reads without usable data: {snap.counters.unavailableReads}.</p>
    </section>
  );
}

export function AlertsApp({ store }: { store: AlertStore }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const nowFn = useCallback(() => store.now(), [store]);
  const now = useNow(nowFn, 1000);
  const [tab, setTab] = useState<Tab>('feed');
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selected, setSelected] = useState<string | null>(null);
  const ctx: ViewCtx = useMemo(() => ({ now, seen: snap.seen, archived: snap.archived }), [now, snap.seen, snap.archived]);
  const prio = priorityAlert(snap.alerts, ctx);
  const open = (id: string) => { setSelected(id); store.markSeen([id]); const a = snap.alerts.find(x => x.id === id); if (a?.origin === 'durable' && !snap.revisions[id]) void store.loadRevisions(id); };
  useEffect(() => { if (selected && !snap.alerts.some(a => a.id === selected)) setSelected(null); }, [snap.alerts, selected]);
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.findIndex(t => t.id === tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]!;
    setTab(next.id);
    document.getElementById('sac-tab-' + next.id)?.focus();
  };
  const pick = (s: StatusFilter) => { setFilters({ ...DEFAULT_FILTERS, status: s }); setTab('feed'); document.getElementById('sac-panel')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); };
  return (
    <div className="mcc nix sac" data-demo={snap.demo ? '1' : '0'}>
      <Boundary name="Header"><Header store={store} snap={snap} now={now} onTab={setTab} /></Boundary>
      {snap.demo ? <div className="nix-demo" role="status">DEMONSTRATION MODE — every alert below is a SAMPLE from the DEMONSTRATION ENGINE. Not market signals; never mixed with live alerts, never notified. <button type="button" className="mcc-link" onClick={() => store.setPrefs({ demo: false })}>Switch to live alerts</button></div> : null}
      {!snap.online ? <div className="sac-banner t-bad" role="alert">You are offline. Alerts shown are the last saved copy; nothing new can arrive until the connection returns.</div> : null}
      {snap.staleMarket && !snap.demo && (snap.health?.monitor.on || snap.alerts.some(a => a.status === 'CONFIRMED')) ? <div className="sac-banner" role="status">Market data is not live ({feedView(snap).text.toLowerCase()}). Prices and level checks may be out of date; no level touch is inferred from stale data.</div> : null}
      {snap.storageError ? <div className="sac-banner t-bad" role="alert">{snap.storageError}</div> : null}
      <Boundary name="Summary"><SummaryCards snap={snap} ctx={ctx} onPick={pick} /></Boundary>
      <div className="sac-top">
        <Boundary name="Priority alert"><PriorityPanel store={store} snap={snap} alert={prio} now={now} onOpen={open} /></Boundary>
        <Boundary name="Sources"><Engines store={store} snap={snap} now={now} /></Boundary>
      </div>
      <div className="nix-tabs" role="tablist" aria-label="Alert centre sections" onKeyDown={onTabKey}>
        {TABS.map(t => <button key={t.id} id={'sac-tab-' + t.id} type="button" role="tab" aria-selected={tab === t.id} aria-controls="sac-panel" tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      <section className="mcc-panel" id="sac-panel" role="tabpanel" aria-labelledby={'sac-tab-' + tab}>
        <div className="mcc-panel-body">
          <Boundary name={TABS.find(t => t.id === tab)?.label ?? 'Section'}>
            {tab === 'feed' ? <AlertFeed store={store} snap={snap} ctx={ctx} filters={filters} setFilters={setFilters} onOpen={open} selected={selected} />
              : tab === 'history' ? <HistoryAnalytics store={store} snap={snap} now={now} />
              : <NotificationCentre store={store} snap={snap} now={now} />}
          </Boundary>
        </div>
      </section>
      <Boundary name="Alert details">{selected ? <AlertDetail store={store} snap={snap} id={selected} now={now} onClose={() => setSelected(null)} onOpen={open} /> : null}</Boundary>
    </div>
  );
}
