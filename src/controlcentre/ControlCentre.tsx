/*
 * SETTINGS & CONTROL CENTRE — shell, overview and the system sections.
 *
 * Analysis and education only: nothing here can place, modify or close an
 * order. Statuses come from real checks (GET probes, the price feed, the paper
 * engine, the updater records); anything that was not observed shows N/A or
 * UNAVAILABLE.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Emergency, PaperSection } from '../settingscentre/SettingsCentre.tsx';
import type { ScNav } from '../settingscentre/SettingsCentre.tsx';
import {
  BACKUP_HOURS, DATE_FORMATS, FREQUENCIES, HEALTH_MINUTES, IDLE_MINUTES, KEEP_POINTS, LANDING_VIEWS, LOCALES, NOTIFY_CATEGORIES,
  REFRESH_SEC, TIME_FORMATS, TIME_ZONES, inQuietHours, sessionStates, validClock, validTimeZone, zoneOffsetLabel, type NotifyCategory
} from './config.ts';
import { CC_SECTIONS, searchSettings, sectionLabel, type CcSection } from './sections.ts';
import type { CcSnap, CcStore } from './store.ts';
import { ago, Empty, feedState, fmt, inFuture, isoMs, setIn, type SectionProps } from './common.tsx';
import { AboutSection, AiSection, ApiSection, ChartSection, LogsSection, MarketDataSection, PerformanceSection, RiskSection, ScannerSection, SignalsSection, StrategySection } from './sections.tsx';
import { Card, ConfirmButton, FileButton, Icon, KV, LegacySlot, Pill, Row, Select, Switch, TextInput, toneOf } from './ui.tsx';

export function ControlCentre({ store, nav }: { store: CcStore; nav: ScNav }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const results = searchSettings(snap.query);
  const dirtyAreas = new Set(snap.pending.map(p => p.area));
  const prev = store.previousPoint();
  return (
    <div className="cc" data-control-centre="settings">
      <header className="cc-top">
        <div className="cc-titlebar">
          <div>
            <h2>Settings &amp; Control Centre</h2>
            <p className="cc-sub">One place for every setting, schedule and system check. Analysis and education only — no control here can place, modify or close an order.</p>
          </div>
          <label className="cc-search">
            <Icon name="search" />
            <input type="search" placeholder="Search settings…" aria-label="Search settings" value={snap.query} onChange={e => store.setQuery(e.target.value)} />
          </label>
        </div>
        <div className="cc-actions" role="toolbar" aria-label="Settings actions">
          <button type="button" className="cc-btn primary" disabled={!snap.pending.length} onClick={() => store.save()}>Save{snap.pending.length ? ` (${snap.pending.length})` : ''}</button>
          <button type="button" className="cc-btn ghost" disabled={!snap.pending.length} onClick={() => store.cancel()}>Cancel</button>
          {store.resettable(snap.section) && <ConfirmButton label="Reset section" confirmLabel="Stage defaults" tone="ghost" title="Stages the factory defaults of this section; nothing changes until you Save." onConfirm={() => store.resetSection(snap.section)} />}
          <ConfirmButton label="Restore previous" confirmLabel={prev ? `Restore ${prev.id}` : 'Restore'} disabled={!prev || snap.pending.length > 0} title={prev ? `Restores the configuration saved before ${fmt(snap, prev.at)}` : 'No previous configuration yet: one is recorded on every Save.'} onConfirm={() => { if (prev) store.restorePoint(prev.id); }} />
          <span className="cc-grow" />
          <button type="button" className="cc-btn ghost" onClick={() => store.exportAll()}>Export</button>
          <FileButton label="Import" accept=".json,application/json" onText={t => store.importAll(t)} />
        </div>
        {snap.pending.length > 0 && <PendingPreview snap={snap} />}
        {snap.loadNote && <div className="cc-note warn" role="status">{snap.loadNote}</div>}
      </header>
      <div className="cc-body">
        <nav className="cc-nav" aria-label="Settings sections">
          {CC_SECTIONS.map(([id, label, icon]) => (
            <button key={id} type="button" data-cc-section={id} className={`cc-navbtn${snap.section === id ? ' on' : ''}${results.length && !results.some(r => r.section === id) ? ' dim' : ''}`} aria-current={snap.section === id ? 'page' : undefined} onClick={() => { store.setSection(id); store.setQuery(''); }}>
              <Icon name={icon} /><span>{label}</span>{sectionDirty(id, dirtyAreas) && <i className="cc-dot" title="Unsaved changes" aria-label="unsaved changes" />}
            </button>
          ))}
        </nav>
        <main className="cc-main" aria-live="polite">
          {snap.query.trim() ? <SearchResults snap={snap} store={store} /> : <SectionView snap={snap} store={store} nav={nav} />}
        </main>
      </div>
      {(snap.flash || snap.paper?.flash) && (
        <div className={`cc-toast ${(snap.flash ?? snap.paper?.flash)?.tone ?? ''}`} role="status" aria-live="polite">
          <span>{(snap.flash ?? snap.paper?.flash)?.text}</span>
          {snap.flash && <button type="button" className="cc-x" aria-label="Dismiss" onClick={() => store.dismissFlash()}><Icon name="x" size={14} /></button>}
        </div>
      )}
    </div>
  );
}

function sectionDirty(id: CcSection, areas: Set<string>): boolean {
  if (id === 'ai') return areas.has('AI Market Intelligence');
  if (id === 'chart') return areas.has('Chart Desk');
  return false;
}

function PendingPreview({ snap }: { snap: CcSnap }) {
  return (
    <details className="cc-pending" open={snap.pending.length <= 6}>
      <summary><b>{snap.pending.length} unsaved change(s)</b> — validated; preview below. Nothing is applied until you press Save.</summary>
      <table className="cc-table">
        <thead><tr><th>Area</th><th>Setting</th><th>Current</th><th>New</th></tr></thead>
        <tbody>{snap.pending.slice(0, 40).map((p, i) => <tr key={i}><td>{p.area}</td><td>{p.label}</td><td className="mono">{p.before}</td><td className="mono">{p.after}</td></tr>)}</tbody>
      </table>
    </details>
  );
}

function SearchResults({ snap, store }: SectionProps) {
  const r = searchSettings(snap.query);
  return (
    <Card title={`Search: “${snap.query.trim()}”`} icon="search">
      {r.length ? (
        <ul className="cc-results">
          {r.map((e, i) => <li key={i}><button type="button" className="cc-link" onClick={() => { store.setSection(e.section); store.setQuery(''); }}><b>{e.label}</b><span>{sectionLabel(e.section)}</span></button></li>)}
        </ul>
      ) : <Empty>No setting matches. Try words such as “time zone”, “quiet hours”, “RSI”, “backup” or “rollback”.</Empty>}
    </Card>
  );
}

function SectionView({ snap, store, nav }: SectionProps & { nav: ScNav }) {
  switch (snap.section) {
    case 'overview': return <Overview snap={snap} store={store} />;
    case 'general': return <General snap={snap} store={store} nav={nav} />;
    case 'appearance': return <Appearance snap={snap} store={store} />;
    case 'marketData': return <MarketDataSection snap={snap} store={store} nav={nav} />;
    case 'scanner': return <ScannerSection snap={snap} store={store} nav={nav} />;
    case 'ai': return <AiSection snap={snap} store={store} />;
    case 'strategy': return <StrategySection snap={snap} store={store} nav={nav} />;
    case 'signals': return <SignalsSection snap={snap} store={store} nav={nav} />;
    case 'risk': return <RiskSection snap={snap} store={store} nav={nav} />;
    case 'chart': return <ChartSection snap={snap} store={store} />;
    case 'notifications': return <Notifications snap={snap} store={store} nav={nav} />;
    case 'automation': return <Automation snap={snap} store={store} nav={nav} />;
    case 'updates': return <Updates snap={snap} store={store} />;
    case 'backup': return <Backup snap={snap} store={store} />;
    case 'security': return <Security snap={snap} store={store} />;
    case 'api': return <ApiSection snap={snap} store={store} />;
    case 'performance': return <PerformanceSection snap={snap} store={store} />;
    case 'logs': return <LogsSection snap={snap} store={store} />;
    case 'about': return <AboutSection snap={snap} store={store} />;
  }
}

function Head({ title, sub }: { title: string; sub: string }) {
  return <div className="cc-section-head"><h2>{title}</h2><p>{sub}</p></div>;
}

/* ================================================================ overview */
function Overview({ snap, store }: SectionProps) {
  const h = snap.runtime.lastHealth, facts = snap.runtime.facts, up = facts.updates, hosted = store.deps.hosted();
  const probe = (id: string) => h?.results.find(r => r.id === id) ?? null;
  const api = probe('api');
  const lastGood = [...snap.runtime.healthRuns].reverse().find(r => r.fail === 0);
  const feed = feedState(snap, store);
  const ft = store.deps.feed();
  const ps = snap.paper?.status ?? null;
  const perm = store.deps.browserPermission();
  const cats = NOTIFY_CATEGORIES.filter(([k]) => snap.saved.notifications.categories[k]).length;
  const quiet = inQuietHours(snap.saved, snap.now);
  const health = h ? (h.fail ? 'warn' : 'good') : '';
  return (
    <>
      <Head title="Overview" sub="Live status of this installation. Every tile shows where its value comes from; nothing is estimated." />
      <div className="cc-tiles">
        <Tile label="Application" value="RUNNING" tone="good" foot={hosted ? 'Hosted deployment (read-only cloud)' : 'Local installation'} />
        <Tile label="Version / build" value={facts.release?.version ?? 'N/A'} tone={facts.release ? '' : 'warn'} foot={facts.release ? `${facts.release.sha ? facts.release.sha.slice(0, 10) : 'commit N/A'} · ${facts.release.buildId ?? 'build N/A'}` : 'Run a system check to read the server release'} />
        <Tile label="Latest verified release" value={hosted ? 'N/A' : up ? (up.candidateSha ? up.candidateSha.slice(0, 10) : up.lastCheckStatus ?? 'Not checked') : 'N/A'} tone={up?.lastCheckError ? 'bad' : ''} foot={hosted ? 'Hosted: delivered by the hosting pipeline' : up ? `Last check ${up.lastCheckAt ? fmt(snap, isoMs(up.lastCheckAt)) : 'never'}` : 'Updater record not read yet'} />
        <Tile label="Automatic updates" value={hosted ? 'NOT APPLICABLE' : up ? (up.available ? (up.autoInstall ? 'AUTO-INSTALL ON' : up.autoCheck ? 'CHECK ONLY' : 'OFF') : 'UNAVAILABLE') : 'N/A'} tone={up?.available ? 'good' : 'warn'} foot={up?.lastInstallStatus ? `Last install: ${up.lastInstallStatus}` : 'No install recorded'} />
        <Tile label="Backup" value={snap.runtime.lastBackupResult ?? 'NONE YET'} tone={snap.runtime.lastBackupResult === 'VERIFIED' ? 'good' : snap.runtime.lastBackupResult ? 'bad' : 'warn'} foot={`Settings restore point ${ago(snap.runtime.lastBackupAt, snap.now)}${up?.lastBackupAt ? ` · update backup ${fmt(snap, isoMs(up.lastBackupAt))}${up.lastBackupVerified ? ' (verified)' : ''}` : ''}`} />
        <Tile label="Server & database" value={api ? (api.ok ? 'RESPONDING' : 'FAILING') : 'NOT CHECKED'} tone={api ? (api.ok ? 'good' : 'bad') : 'warn'} foot={api ? `${api.detail.slice(0, 70)} · ${api.ms ?? '—'} ms` : 'Run a system check'} />
        <Tile label="Market data" value={feed.text} tone={feed.tone} foot={ft.lastTickAt ? `Last tick ${ago(ft.lastTickAt, snap.now)} · feed ${ft.status}` : 'No tick received in this visit'} />
        <Tile label="Scanner" value={ps?.scanner ?? 'N/A'} tone={toneOf(ps?.scanner)} foot={ps ? `Last scan ${ago(ps.lastScan, snap.now)}` : 'Paper engine unavailable'} />
        <Tile label="Notifications" value={`${cats}/6 CATEGORIES`} tone={cats ? 'good' : 'warn'} foot={`Browser: ${perm}${quiet ? ' · quiet hours active' : ''}`} />
        <Tile label="Last successful check" value={lastGood ? ago(lastGood.at, snap.now) : 'NONE'} tone={lastGood ? 'good' : 'warn'} foot={lastGood ? fmt(snap, lastGood.at) : 'No check without failures yet'} />
      </div>
      <Card title="Health summary" icon="activity" right={<button type="button" className="cc-btn ghost" disabled={snap.checking} onClick={() => void store.runCheck()}>{snap.checking ? 'Checking…' : 'Run system check'}</button>}>
        {h ? (
          <>
            <p className={`cc-health ${health}`}><b>{h.ok}</b> responding · <b>{h.fail}</b> failing · checked {ago(h.at, snap.now)} ({h.trigger})</p>
            <table className="cc-table">
              <thead><tr><th>Check</th><th>Status</th><th>Latency</th><th>Detail</th></tr></thead>
              <tbody>{h.results.map(r => <tr key={r.id}><td>{r.label}</td><td><Pill tone={!r.applicable ? '' : r.ok ? 'good' : 'bad'}>{!r.applicable ? 'N/A' : r.ok ? 'OK' : 'FAIL'}</Pill></td><td className="mono">{r.ms === null ? '—' : `${r.ms} ms`}</td><td>{r.detail}</td></tr>)}</tbody>
            </table>
          </>
        ) : <Empty>No system check has run in this browser yet.</Empty>}
      </Card>
      {snap.saved.general.sessionDisplay && <SessionClock snap={snap} />}
    </>
  );
}
function Tile({ label, value, tone, foot }: { label: string; value: string; tone: string; foot: string }) {
  return <div className={`cc-tile ${tone}`}><div className="cc-tile-k">{label}</div><div className="cc-tile-v">{value}</div><div className="cc-tile-f">{foot}</div></div>;
}
function SessionClock({ snap }: { snap: CcSnap }) {
  const tz = snap.saved.general.timeZone;
  return (
    <Card title="Market-session clock" icon="gauge" sub="Conventional local trading hours, Monday–Friday, computed from the clock only — a schedule, not a statement about liquidity or prices.">
      <div className="cc-sessions">
        <div className="cc-session now"><b>{fmt(snap, snap.now, true)}</b><span>{tz} ({zoneOffsetLabel(tz, snap.now)})</span></div>
        {sessionStates(snap.now).map(s => <div key={s.name} className={`cc-session ${s.open ? 'open' : ''}`}><b>{s.name}</b><Pill tone={s.open ? 'good' : ''}>{s.open ? 'OPEN' : 'CLOSED'}</Pill></div>)}
      </div>
    </Card>
  );
}

/* ================================================================ general */
function General({ snap, store, nav }: SectionProps & { nav: ScNav }) {
  const g = snap.control.general;
  const edit = (path: readonly string[], v: unknown, what: string) => store.editControl(c => setIn(c, path, v), what);
  const zones = (TIME_ZONES as readonly string[]).includes(g.timeZone) ? TIME_ZONES as readonly string[] : [g.timeZone, ...TIME_ZONES];
  return (
    <>
      <Head title="General" sub="Regional formats, start-up behaviour and defaults. Changes are staged; press Save to apply." />
      <Card title="Region & time" icon="sliders">
        <Row label="Language" hint="The interface is available in English only; no other translation is installed.">
          <Select label="Number and date locale" value={g.locale} options={LOCALES} onChange={v => edit(['general', 'locale'], v, 'Locale')} />
        </Row>
        <Row label="Time zone" hint={`Used by this centre, its logs, quiet hours and the session clock. Default: Africa/Nairobi (EAT, UTC+3). Now ${zoneOffsetLabel(g.timeZone, snap.now)}.`}>
          <Select label="Time zone" value={g.timeZone} options={zones.map(z => [z, z] as const)} onChange={v => edit(['general', 'timeZone'], v, 'Time zone')} />
        </Row>
        <Row label="Other time zone (IANA name)" hint="For example Europe/Paris. Validated against the browser's time-zone database.">
          <TextInput label="IANA time zone" value="" placeholder="Region/City" width={160} onCommit={v => { if (!v) return true; if (!validTimeZone(v)) { store.flash(`"${v}" is not a valid time zone name.`, 'bad'); return false; } return edit(['general', 'timeZone'], v, 'Time zone'); }} />
        </Row>
        <Row label="Date format"><Select label="Date format" value={g.dateFormat} options={DATE_FORMATS} onChange={v => edit(['general', 'dateFormat'], v, 'Date format')} /></Row>
        <Row label="Time format"><Select label="Time format" value={g.timeFormat} options={TIME_FORMATS} onChange={v => edit(['general', 'timeFormat'], v, 'Time format')} /></Row>
        <p className="cc-preview">Preview: <b className="mono">{fmt({ ...snap, saved: snap.control }, snap.now, true)}</b></p>
      </Card>
      <Card title="Start-up & refresh" icon="gauge">
        <Row label="Landing page" hint="The screen opened after sign-in."><Select label="Landing page" value={g.landingPage} options={LANDING_VIEWS} onChange={v => edit(['general', 'landingPage'], v, 'Landing page')} /></Row>
        <Row label="Opening section of this centre"><Select label="Opening section" value={g.startupSection} options={CC_SECTIONS.map(([id, l]) => [id, l] as const)} onChange={v => edit(['general', 'startupSection'], v, 'Opening section')} /></Row>
        <Row label="Status refresh" hint="While this centre is open, the system check is refreshed at this interval (GET requests only)."><Select label="Status refresh" value={g.refreshSec} options={REFRESH_SEC.map(s => [s, s < 60 ? `${s} seconds` : `${s / 60} minute${s > 60 ? 's' : ''}`] as const)} onChange={v => edit(['general', 'refreshSec'], v, 'Status refresh')} /></Row>
        <Row label="Market-session clock" hint="Shows Sydney / Tokyo / London / New York session hours in the overview."><Switch label="Market-session clock" checked={g.sessionDisplay} onChange={v => edit(['general', 'sessionDisplay'], v, 'Session clock')} /></Row>
      </Card>
      {snap.paper && store.deps.paper
        ? <div className="cc-embed"><PaperSection snap={{ ...snap.paper, section: 'general' }} store={store.deps.paper} nav={nav} /><p className="cc-note">Default market and timeframe above are the shared defaults of the scanner and the paper Manual Trading Centre.</p></div>
        : <Empty>The paper engine is not available, so the default market and timeframe cannot be shown.</Empty>}
    </>
  );
}

/* ================================================================ appearance */
function Appearance({ snap, store }: SectionProps) {
  const a = snap.control.appearance;
  return (
    <>
      <Head title="Appearance & Layout" sub="Theme and tables apply immediately (existing settings). Accessibility options are staged until Save." />
      <Card title="Theme & tables" icon="palette" sub="Applies immediately on this device.">
        <LegacySlot ids={['cc:appearance']} host={store.deps.host} park={store.deps.park} title="Theme and compact tables" />
      </Card>
      <Card title="Accessibility" icon="palette">
        <Row label="Text size" hint="Scales the text of the whole app."><Select label="Text size" value={a.textSize} options={[['normal', 'Normal'], ['large', 'Large']] as const} onChange={v => store.editControl(c => setIn(c, ['appearance', 'textSize'], v), 'Text size')} /></Row>
        <Row label="Reduce motion" hint="Turns off animations and transitions."><Switch label="Reduce motion" checked={a.reducedMotion} onChange={v => store.editControl(c => setIn(c, ['appearance', 'reducedMotion'], v), 'Reduce motion')} /></Row>
      </Card>
      <Card title="Brand & logo" icon="palette" collapsible>
        <LegacySlot ids={['settingsBrandCard']} host={store.deps.host} park={store.deps.park} title="Brand and logo" />
      </Card>
    </>
  );
}

/* ================================================================ notifications */
function Notifications({ snap, store, nav }: SectionProps & { nav: ScNav }) {
  const n = snap.control.notifications;
  const st = snap.notifyStats;
  const quietNow = inQuietHours(snap.control, snap.now);
  const perm = store.deps.browserPermission();
  return (
    <>
      <Head title="Notifications" sub="What may interrupt you and when. Events are always kept in the notification centre history; these settings only control pop-ups, browser notifications and sounds." />
      <Card title="Categories" icon="bell" right={<button type="button" className="cc-btn ghost" onClick={() => void store.testNotification()}>Send test notification</button>}>
        {NOTIFY_CATEGORIES.map(([k, label, hint]) => (
          <Row key={k} label={label} hint={hint}><Switch label={label} checked={n.categories[k as NotifyCategory]} onChange={v => store.editControl(c => setIn(c, ['notifications', 'categories', k], v), label)} /></Row>
        ))}
        <Row label="Frequency" hint="Limits pop-ups per category."><Select label="Frequency" value={n.frequency} options={FREQUENCIES} onChange={v => store.editControl(c => setIn(c, ['notifications', 'frequency'], v), 'Frequency')} /></Row>
      </Card>
      <Card title="Quiet hours" icon="bell" sub={`In ${snap.control.general.timeZone}. ${n.quiet.enabled ? (quietNow ? 'Quiet hours are active now.' : 'Not active now.') : 'Off.'}`}>
        <Row label="Quiet hours"><Switch label="Quiet hours" checked={n.quiet.enabled} onChange={v => store.editControl(c => setIn(c, ['notifications', 'quiet', 'enabled'], v), 'Quiet hours')} /></Row>
        <Row label="From (HH:MM)"><TextInput label="Quiet hours start" value={n.quiet.start} pattern="[0-2][0-9]:[0-5][0-9]" width={80} onCommit={v => validClock(v) ? store.editControl(c => setIn(c, ['notifications', 'quiet', 'start'], v), 'Quiet hours start') : (store.flash('Use HH:MM (00:00–23:59).', 'bad'), false)} /></Row>
        <Row label="Until (HH:MM)"><TextInput label="Quiet hours end" value={n.quiet.end} pattern="[0-2][0-9]:[0-5][0-9]" width={80} onCommit={v => validClock(v) ? store.editControl(c => setIn(c, ['notifications', 'quiet', 'end'], v), 'Quiet hours end') : (store.flash('Use HH:MM (00:00–23:59).', 'bad'), false)} /></Row>
      </Card>
      <Card title="Delivery" icon="bell">
        <KV rows={[
          ['Browser permission', <Pill key="p" tone={toneOf(perm)}>{perm.toUpperCase()}</Pill>],
          ['Delivered (this visit)', String(st.delivered)], ['Held back (this visit)', String(st.suppressed)],
          ['Last delivered', st.lastDeliveredAt ? fmt(snap, st.lastDeliveredAt, true) : 'none'],
          ['Last held back', st.lastSuppressedAt ? `${fmt(snap, st.lastSuppressedAt, true)} (${st.lastReason ?? '—'})` : 'none']
        ]} />
        {perm !== 'granted' && perm !== 'unsupported' && <button type="button" className="cc-btn ghost" onClick={() => void store.enableBrowser()}>Allow browser notifications</button>}
      </Card>
      {snap.paper && store.deps.paper && <div className="cc-embed"><PaperSection snap={{ ...snap.paper, section: 'notifications' }} store={store.deps.paper} nav={nav} /></div>}
      <Card title="WhatsApp, browser alerts & session" icon="bell" collapsible defaultOpen={false}>
        <LegacySlot ids={['settingsNotifCard']} host={store.deps.host} park={store.deps.park} title="Existing notification settings" />
      </Card>
    </>
  );
}

/* ================================================================ automation */
function Automation({ snap, store, nav }: SectionProps & { nav: ScNav }) {
  const p = snap.paper, ps = p?.status ?? null, cfg = p?.cfg ?? null, a = snap.control.automation, up = snap.runtime.facts.updates, rt = store.deps.runtime;
  const st = snap.notifyStats, intel = snap.intel;
  const scanEvery = cfg ? cfg.scanner.intervalSec * 1000 : 0;
  const errRows = p ? p.rows.filter(r => r.status === 'UNAVAILABLE') : [];
  type Job = { name: string; on: boolean; last: number | null; next: number | null; every: string; result: string; error: string };
  const jobs: Job[] = [
    { name: 'Market scanning', on: ps?.scanner === 'ON', last: ps?.lastScan ?? null, next: ps?.scanner === 'ON' && ps.lastScan ? ps.lastScan + scanEvery : null, every: cfg ? `${cfg.scanner.intervalSec}s` : '—', result: ps ? (ps.scanning ? 'Scanning…' : `${p?.rows.filter(r => r.lastScan).length ?? 0} instrument(s) read`) : 'N/A', error: errRows.length ? `${errRows.length} instrument(s): ${errRows[0]?.note ?? ''}` : '' },
    { name: 'Signal detection', on: ps?.signalEngine === 'ON', last: ps?.lastSignal?.at ?? null, next: null, every: 'with each scan', result: ps?.lastSignal ? `${ps.lastSignal.symbol} ${ps.lastSignal.tf} ${ps.lastSignal.signal}` : 'No signal yet', error: '' },
    { name: 'Notification delivery', on: NOTIFY_CATEGORIES.some(([k]) => snap.saved.notifications.categories[k]), last: st.lastDeliveredAt, next: null, every: snap.saved.notifications.frequency, result: `${st.delivered} delivered · ${st.suppressed} held back`, error: '' },
    { name: 'Scheduled AI analysis', on: !!intel && intel.refreshSec > 0, last: null, next: null, every: intel ? (intel.refreshSec ? `${intel.refreshSec / 60} min (while open)` : 'manual') : '—', result: 'Shown in AI Market Intelligence', error: '' },
    { name: 'Restore points (backup)', on: a.backup.enabled, last: snap.runtime.lastBackupAt, next: rt.nextBackupAt(), every: `${a.backup.everyHours} h`, result: snap.runtime.lastBackupResult ?? 'none yet', error: snap.runtime.lastBackupError ?? '' },
    { name: 'Health checks', on: a.healthCheck.enabled, last: snap.runtime.lastHealth?.at ?? null, next: rt.nextHealthAt(), every: `${a.healthCheck.everyMin} min`, result: snap.runtime.lastHealth ? `${snap.runtime.lastHealth.ok} OK · ${snap.runtime.lastHealth.fail} failing` : 'none yet', error: snap.runtime.lastHealth?.results.filter(r => r.applicable && !r.ok).map(r => r.label).join(', ') ?? '' },
    { name: 'Update checks', on: !store.deps.hosted() && up?.autoCheck === true, last: isoMs(up?.lastCheckAt), next: null, every: store.deps.hosted() ? 'not applicable (hosted)' : up?.schedule ?? '—', result: up?.lastCheckStatus ?? (store.deps.hosted() ? 'N/A' : 'not read yet'), error: up?.lastCheckError ?? '' }
  ];
  return (
    <>
      <Head title="Automation Centre" sub="Every scheduled job with its real state. The paper automation is a simulation and has no broker or order path." />
      {p && store.deps.paper && <Emergency snap={p} store={store.deps.paper} />}
      <Card title="Jobs" icon="cog">
        <div className="cc-table-wrap">
          <table className="cc-table">
            <thead><tr><th>Job</th><th>State</th><th>Last run</th><th>Next run</th><th>Frequency</th><th>Last result</th><th>Error</th></tr></thead>
            <tbody>{jobs.map(j => <tr key={j.name}><td><b>{j.name}</b></td><td><Pill tone={j.on ? 'good' : 'warn'}>{j.on ? 'ENABLED' : 'OFF'}</Pill></td><td title={j.last ? fmt(snap, j.last, true) : ''}>{ago(j.last, snap.now)}</td><td>{j.on ? inFuture(j.next, snap.now) : '—'}</td><td>{j.every}</td><td>{j.result}</td><td className={j.error ? 'bad' : ''}>{j.error || '—'}</td></tr>)}</tbody>
          </table>
        </div>
      </Card>
      <Card title="System schedules" icon="cog" sub="Run by this app while it is open in a browser tab.">
        <Row label="Scheduled health checks" hint="Read-only GET checks of the API, platform status, updates, news and integrations."><Switch label="Scheduled health checks" checked={a.healthCheck.enabled} onChange={v => store.editControl(c => setIn(c, ['automation', 'healthCheck', 'enabled'], v), 'Health checks')} /></Row>
        <Row label="Health-check interval"><Select label="Health-check interval" value={a.healthCheck.everyMin} options={HEALTH_MINUTES.map(m => [m, `${m} minutes`] as const)} onChange={v => store.editControl(c => setIn(c, ['automation', 'healthCheck', 'everyMin'], v), 'Health-check interval')} /></Row>
        <Row label="Scheduled restore points" hint="A verified copy of the settings in this browser (no credentials)."><Switch label="Scheduled restore points" checked={a.backup.enabled} onChange={v => store.editControl(c => setIn(c, ['automation', 'backup', 'enabled'], v), 'Restore points')} /></Row>
        <Row label="Restore-point interval"><Select label="Restore-point interval" value={a.backup.everyHours} options={BACKUP_HOURS.map(h => [h, `${h} hours`] as const)} onChange={v => store.editControl(c => setIn(c, ['automation', 'backup', 'everyHours'], v), 'Restore-point interval')} /></Row>
      </Card>
      {p && store.deps.paper && (
        <>
          <Card title="Paper automation (simulation)" icon="cog" collapsible><div className="cc-embed"><PaperSection snap={{ ...p, section: 'automation' }} store={store.deps.paper} nav={nav} /></div></Card>
          <Card title="Monitoring" icon="activity" collapsible defaultOpen={false}><div className="cc-embed"><PaperSection snap={{ ...p, section: 'monitoring' }} store={store.deps.paper} nav={nav} /></div></Card>
          <Card title="Automation history" icon="list" collapsible defaultOpen={false}><div className="cc-embed"><PaperSection snap={{ ...p, section: 'history' }} store={store.deps.paper} nav={nav} /></div></Card>
        </>
      )}
    </>
  );
}

/* ================================================================ updates */
function Updates({ snap, store }: SectionProps) {
  useEffect(() => { store.deps.openUpdates(); }, []);
  const up = snap.runtime.facts.updates;
  return (
    <>
      <Head title="System Updates" sub="Verified local updates: detection, verification, backup, installation, health checks and rollback. A newer release is installed only after every check passes." />
      {store.deps.hosted() && <div className="cc-note">This is a hosted deployment: it is updated by its hosting pipeline. The local updater below applies to the Windows installation.</div>}
      {up && <KV rows={[['Installed', `${up.installedVersion ?? 'N/A'} · ${up.installedSha ? up.installedSha.slice(0, 10) : 'commit N/A'}`], ['Rollback', up.rollbackAvailable === null ? 'N/A' : up.rollbackAvailable ? 'Available' : 'Not available'], ['Update backups kept', up.backups === null ? 'N/A' : String(up.backups)]]} />}
      <LegacySlot ids={['settingsSystemUpdates']} host={store.deps.host} park={store.deps.park} title="System updates" />
    </>
  );
}

/* ================================================================ backup */
function Backup({ snap, store }: SectionProps) {
  const a = snap.control.automation.backup, up = snap.runtime.facts.updates;
  const points = [...snap.points].reverse();
  return (
    <>
      <Head title="Backup & Recovery" sub="Verified restore points of the configuration, export / import, and the update backups of the local installation. Every restore point and every Save is also copied to Google Drive (or downloaded to this computer when Drive cannot be reached). Restoring always asks for confirmation and first saves a safety point." />
      <DriveCard snap={snap} store={store} />
      <Card title="Restore points" icon="archive" right={<button type="button" className="cc-btn ghost" onClick={() => store.createPoint()}>Create restore point now</button>}>
        <KV rows={[
          ['Recovery status', snap.runtime.lastBackupResult === 'VERIFIED' ? 'Ready — latest restore point verified' : snap.runtime.lastBackupResult ? `Last attempt: ${snap.runtime.lastBackupResult}` : 'No restore point yet'],
          ['Location', 'This browser (local storage), and a copy of each point in Google Drive (see above) — settings only, no credentials, positions or history'],
          ['Schedule', a.enabled ? `Every ${a.everyHours} h · keep ${a.keep}` : 'Off (manual only)'],
          ['Last restore point', snap.runtime.lastBackupAt ? `${fmt(snap, snap.runtime.lastBackupAt)} (${ago(snap.runtime.lastBackupAt, snap.now)})` : 'never']
        ]} />
        {points.length ? (
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead><tr><th>Point</th><th>Created</th><th>Reason</th><th>Contains</th><th /></tr></thead>
              <tbody>{points.map(p => (
                <tr key={p.id}><td className="mono">{p.id}</td><td>{fmt(snap, p.at)}</td><td>{p.reason}</td><td>Control Centre{p.paper ? ' · scanner/strategy' : ''}{p.intel ? ' · AI settings' : ''}</td>
                  <td><ConfirmButton label="Restore" confirmLabel="Confirm restore" disabled={snap.pending.length > 0} title={snap.pending.length ? 'Save or cancel pending changes first' : 'Replaces the current settings (a safety point is taken first)'} onConfirm={() => store.restorePoint(p.id)} /></td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>No restore points yet. One is created on every Save and on the schedule.</Empty>}
      </Card>
      <Card title="Schedule" icon="archive">
        <Row label="Automatic restore points"><Switch label="Automatic restore points" checked={a.enabled} onChange={v => store.editControl(c => setIn(c, ['automation', 'backup', 'enabled'], v), 'Automatic restore points')} /></Row>
        <Row label="Frequency"><Select label="Restore-point frequency" value={a.everyHours} options={BACKUP_HOURS.map(h => [h, `Every ${h} hours`] as const)} onChange={v => store.editControl(c => setIn(c, ['automation', 'backup', 'everyHours'], v), 'Restore-point frequency')} /></Row>
        <Row label="Keep"><Select label="Restore points kept" value={a.keep} options={KEEP_POINTS.map(k => [k, `${k} points`] as const)} onChange={v => store.editControl(c => setIn(c, ['automation', 'backup', 'keep'], v), 'Restore points kept')} /></Row>
      </Card>
      <Card title="Export & import" icon="download" sub="The export contains settings only — never passwords, API keys, tokens, positions or trading history. An import is validated and staged; you review it and press Save.">
        <div className="cc-row-actions"><button type="button" className="cc-btn ghost" onClick={() => store.exportAll()}>Export settings</button><FileButton label="Import settings" accept=".json,application/json" onText={t => store.importAll(t)} /></div>
      </Card>
      <Card title="Update backups (local installation)" icon="archive">
        {store.deps.hosted() ? <Empty>Not applicable on a hosted deployment.</Empty> : up ? (
          <KV rows={[
            ['Last update backup', up.lastBackupAt ? fmt(snap, isoMs(up.lastBackupAt)) : 'none'], ['Verified', up.lastBackupVerified === null ? 'N/A' : up.lastBackupVerified ? 'Yes' : 'NO'],
            ['Rollback', up.rollbackAvailable ? 'Available — use System Updates › Roll back' : 'Not available'], ['Backups kept', up.backups === null ? 'N/A' : String(up.backups)]
          ]} />
        ) : <Empty>Updater record not read yet — run a system check.</Empty>}
        <button type="button" className="cc-btn ghost" onClick={() => store.setSection('updates')}>Open System Updates</button>
      </Card>
      <Card title="Journal data" icon="archive" collapsible defaultOpen={false}>
        <LegacySlot ids={['cc:data']} host={store.deps.host} park={store.deps.park} title="Journal data" />
      </Card>
    </>
  );
}

/* ---------------------------------------------------------------- Google Drive copy */
const DRIVE_SOURCE: Record<string, string> = { setting: 'chosen here', env: 'BACKUP_DRIVE_DIR on the PC', auto: 'found automatically (Google Drive for Desktop)' };
function DriveCard({ snap, store }: SectionProps) {
  const o = snap.offsite, st = o.status, last = snap.runtime.lastOffsite, hosted = store.deps.hosted();
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<unknown>) => { setBusy(true); void fn().finally(() => setBusy(false)); };
  const state: [string, 'good' | 'warn' | 'bad'] = !o.enabled ? ['NOT AVAILABLE', 'bad']
    : hosted ? ['DOWNLOADS (WEBSITE)', 'warn']
    : !o.checked ? ['CHECKING', 'warn']
    : !st ? ['PC SERVER NOT REACHED', 'warn']
    : st.ready ? ['GOOGLE DRIVE READY', 'good'] : ['DRIVE FOLDER NOT FOUND', 'bad'];
  const where = !o.enabled ? 'Backups are kept in this browser only.'
    : hosted ? 'This is the website: every backup is downloaded to this computer. Google Drive copies are made by the PC app.'
    : !o.checked ? 'Asking the PC app…'
    : !st ? 'The PC app could not be asked. Until it can, every backup is downloaded to this computer.'
    : st.ready ? (st.folder ?? '') : (st.reason ?? 'The Google Drive folder cannot be reached; every backup is downloaded to this computer.');
  const lastText = !last ? 'none yet'
    : `${fmt(snap, last.at)} (${ago(last.at, snap.now)}) · ${last.where === 'drive' ? 'Google Drive' : last.where === 'download' ? 'downloaded to this computer' : 'FAILED'}${last.file ? ` · ${last.file}` : ''}`;
  return (
    <Card title="Google Drive" icon="archive" sub="Every restore point and every Save is copied as a settings file. In the PC app it goes to your Google Drive folder and Google Drive for Desktop uploads it. When that folder cannot be reached, the file is downloaded to this computer instead (your browser may ask once to allow several downloads)."
      right={<div className="cc-row-actions"><button type="button" className="cc-btn ghost" disabled={busy || !o.enabled} onClick={() => run(() => store.backupNow())}>Back up now</button>{!hosted && <button type="button" className="cc-btn ghost" disabled={busy || !o.enabled} onClick={() => run(() => store.checkDrive())}>Check Google Drive</button>}</div>}>
      <KV rows={[
        ['Status', <Pill tone={state[1]}>{state[0]}</Pill>],
        ['Saving to', where],
        ...(st && st.folder ? [['Folder', `${DRIVE_SOURCE[st.source ?? ''] ?? '—'}${st.looksLikeDrive ? '' : ' · this folder does not look like Google Drive; files saved there may not be uploaded'}`] as const] : []),
        ...(st && st.ready ? [['Backups in the folder', `${st.files}${st.keep ? ` (the newest ${st.keep} are kept)` : ''}${st.latest ? ` · latest ${st.latest.name}` : ''}`] as const] : []),
        ['Last copy', `${lastText}${o.pending ? ' · copying…' : ''}`],
        ...(last && last.where !== 'drive' && last.detail ? [['Why', last.detail] as const] : [])
      ]} />
      {!hosted && o.enabled && (
        <Row label="Google Drive folder" hint="Leave it empty to find Google Drive for Desktop automatically (for example G:\My Drive\SHELRICKTECK-Backups). The folder is created inside a folder that already exists.">
          <span className="cc-row-actions">
            <input className="cc-input mono" aria-label="Google Drive folder" style={{ width: 300 }} placeholder={st?.folder ?? 'G:\\My Drive\\SHELRICKTECK-Backups'} value={folder} onChange={e => setFolder(e.target.value)} />
            <button type="button" className="cc-btn ghost" disabled={busy || !folder.trim()} onClick={() => run(async () => { if (await store.chooseDriveFolder(folder)) setFolder(''); })}>Use this folder</button>
            {st?.source === 'setting' && <button type="button" className="cc-btn ghost" disabled={busy} onClick={() => run(() => store.chooseDriveFolder(''))}>Find automatically</button>}
          </span>
        </Row>
      )}
    </Card>
  );
}

/* ================================================================ security */
function Security({ snap, store }: SectionProps) {
  const s = store.deps.session(), facts = snap.runtime.facts, h = snap.runtime.lastHealth;
  const platform = h?.results.find(r => r.id === 'platform') ?? null;
  const auth = !platform ? 'NOT CHECKED' : platform.status === 401 ? 'NO API SESSION' : platform.ok ? 'AUTHENTICATED' : `FAILING (HTTP ${platform.status || '—'})`;
  const events = [
    ...snap.audit.filter(e => e.type === 'auth').map(e => ({ at: e.at, text: e.title })),
    ...store.deps.sessionLog().map(e => ({ at: e.t, text: e.text }))
  ].sort((a, b) => b.at - a.at).slice(0, 15);
  return (
    <>
      <Head title="Security & Authentication" sub="Session, sign-out and credential status. Credentials are never displayed; existing protections are unchanged." />
      <Card title="Session" icon="lock" right={s.signedIn ? <button type="button" className="cc-btn danger" onClick={() => store.deps.signOut()}>Sign out</button> : undefined}>
        <KV rows={[
          ['Session', <Pill key="s" tone={s.signedIn ? 'good' : 'warn'}>{s.signedIn ? 'SIGNED IN' : 'SIGNED OUT'}</Pill>], ['User', s.name ?? '—'], ['Mode', s.mode], ['Broker connection', s.broker],
          ['API authentication', <Pill key="a" tone={toneOf(auth)}>{auth}</Pill>],
          ['Trading permissions', facts.executionAvailable === null ? 'N/A (run a system check)' : facts.executionAvailable ? 'Execution available' : `Analysis only — execution disabled by release policy ${facts.releaseCode ?? ''}`]
        ]} />
      </Card>
      <Card title="Session timeout" icon="lock">
        <Row label="Idle sign-out" hint="Signs out with the app's existing sign-out after this much inactivity (pointer, keyboard, scroll or touch)."><Select label="Idle sign-out" value={snap.control.security.idleMinutes} options={IDLE_MINUTES.map(m => [m, m ? `After ${m} minutes` : 'Never'] as const)} onChange={v => store.editControl(c => setIn(c, ['security', 'idleMinutes'], v), 'Idle sign-out')} /></Row>
        <p className="cc-note">Password management: this app has no app-level password. MT5 and cloud-sync passwords are typed into their own forms, used once and never stored in this browser.</p>
      </Card>
      <Card title="Credentials (masked)" icon="lock">
        <table className="cc-table">
          <thead><tr><th>Credential</th><th>Status</th><th>Where it is kept</th></tr></thead>
          <tbody>{store.deps.credentials().map(c => <tr key={c.name}><td>{c.name}</td><td><Pill tone={c.present ? 'good' : ''}>{c.present ? 'SET ••••••' : 'NOT SET'}</Pill></td><td>{c.where}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="Security events & login history" icon="list">
        {events.length ? <ul className="cc-events">{events.map((e, i) => <li key={i}><span className="mono">{fmt(snap, e.at)}</span> {e.text}</li>)}</ul> : <Empty>No security events recorded in this browser.</Empty>}
        <button type="button" className="cc-btn ghost" onClick={() => store.deps.go('security')}>Open Security &amp; Audit Logs</button>
      </Card>
      <Card title="Saved broker details" icon="lock" collapsible defaultOpen={false}>
        <LegacySlot ids={['sessLogCard']} host={store.deps.host} park={store.deps.park} title="Session log and saved broker details" />
      </Card>
    </>
  );
}

