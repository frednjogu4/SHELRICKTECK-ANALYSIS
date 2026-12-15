/* Alerts centre and settings (stored on this device with the app's other preferences). */
import type { NewsStore, NewsSnapshot } from '../store.ts';
import { CURRENCIES, IMPACTS, NEWS_CATEGORIES, PRESET_LABEL, REFRESH_CHOICES, type AlertPrefs, type DatePreset, type Impact, type ProviderHealth } from '../types.ts';
import { TIMEZONES, zoneLabel, ago } from '../time.ts';
import { Badge } from '../../command/components/ui.tsx';
import { Pills, toggle } from './bits.tsx';

const STATE_TONE: Readonly<Record<string, 'good' | 'warn' | 'bad' | 'muted'>> = { ok: 'good', degraded: 'warn', rate_limited: 'warn', down: 'bad', not_configured: 'muted', unknown: 'muted' };
const STATE_TEXT: Readonly<Record<string, string>> = { ok: 'Connected', degraded: 'Degraded', rate_limited: 'Rate limited', down: 'Unavailable', not_configured: 'Not configured', unknown: 'Not read yet' };

export function ProviderTable({ providers, now }: { providers: readonly ProviderHealth[]; now: number }) {
  if (!providers.length) return <p className="t2">No provider status has been reported yet.</p>;
  return (
    <div className="nix-tablewrap" style={{ display: 'block' }}>
      <table className="nix-prov">
        <thead><tr><th>Provider</th><th>Type</th><th>Status</th><th>Last success</th><th>Latency</th><th>Last problem</th></tr></thead>
        <tbody>{providers.map(p => (
          <tr key={p.id}><td>{p.name}</td><td className="t2">{p.kind.replace('_', ' ')}</td><td><Badge tone={STATE_TONE[p.state] ?? 'muted'}>{STATE_TEXT[p.state] ?? p.state}</Badge></td>
            <td>{p.lastOkAt ? ago(p.lastOkAt, now) : '—'}</td><td className="num">{p.latencyMs !== null ? p.latencyMs + ' ms' : '—'}</td><td className="t2">{p.lastError ? p.lastError + (p.lastErrorAt ? ' (' + ago(p.lastErrorAt, now) + ')' : '') : '—'}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label className="nix-check"><input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />{label}</label>;
}

export function AlertsCentre({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const a = snap.settings.alerts;
  const set = (p: Partial<AlertPrefs>) => store.updateAlerts(p);
  return (
    <>
      <div className="nix-notes">
        <p>Alerts are informational notices in the app's notification centre (and the browser, if allowed). They never place, change or close a trade.</p>
        {snap.demo ? <p className="warn">Alerts are paused in demo mode.</p> : null}
        {a.approaching && !snap.synced ? <p className="warn">"Approaching" alerts wait until this device's clock has been verified against the server.</p> : null}
      </div>
      <div className="nix-form">
        <section className="nix-box">
          <h3>Delivery</h3>
          <Check label="Alerts on" checked={a.enabled} onChange={v => set({ enabled: v })} />
          <Check label="Browser notifications" checked={a.browser} disabled={!a.enabled} onChange={v => { if (v && snap.browserPermission !== 'granted') void store.enableBrowser(); else set({ browser: v }); }} />
          <span className="t2" style={{ fontSize: 11.5 }}>Browser permission: {snap.browserPermission}. Alerts keep checking every few minutes while you are in other views of the app.</span>
        </section>
        <section className="nix-box">
          <h3>When</h3>
          <Check label="A release is approaching" checked={a.approaching} onChange={v => set({ approaching: v })} />
          <label className="nix-field"><span>Minutes before</span>
            <select className="mcc-input" value={a.approachingMin} onChange={e => set({ approachingMin: Number(e.target.value) })}>{[5, 10, 15, 30, 60].map(m => <option key={m} value={m}>{m} min</option>)}</select></label>
          <Check label="A result is published" checked={a.released} onChange={v => set({ released: v })} />
          <Check label="The result differs from the forecast" checked={a.surprise} onChange={v => set({ surprise: v })} />
          <Check label="A release is delayed or rescheduled" checked={a.delayed} onChange={v => set({ delayed: v })} />
          <Check label="A figure is revised" checked={a.revised} onChange={v => set({ revised: v })} />
          <Check label="An official central-bank headline appears" checked={a.importantNews} onChange={v => set({ importantNews: v })} />
        </section>
        <section className="nix-box">
          <h3>Which releases</h3>
          <div className="sub">Impact</div>
          <Pills<Impact> label="Alert impact" options={IMPACTS} selected={a.impacts} onToggle={v => set({ impacts: toggle(a.impacts, v) })} />
          <div className="sub">Also, regardless of impact</div>
          <Check label="Inflation releases" checked={a.inflation} onChange={v => set({ inflation: v })} />
          <Check label="Employment releases" checked={a.employment} onChange={v => set({ employment: v })} />
          <Check label="Central-bank decisions and statements" checked={a.centralBank} onChange={v => set({ centralBank: v })} />
          <div className="sub">Currencies (none selected = all)</div>
          <Pills label="Alert currencies" options={CURRENCIES.map(c => c.code)} selected={a.currencies} onToggle={v => set({ currencies: toggle(a.currencies, v) })} />
        </section>
      </div>
      <h3 className="mcc-h3">Recent alerts</h3>
      {snap.alertLog.length ? (
        <>
          <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12.5 }}>{snap.alertLog.slice(0, 30).map(l => <li key={l.key + l.at}><b>{l.title}</b> — {l.body} <span className="t2">({ago(l.at, snap.now)})</span></li>)}</ul>
          <button type="button" className="mcc-link" onClick={() => store.clearAlertLog()}>Clear list</button>
        </>
      ) : <p className="t2" style={{ fontSize: 12.5 }}>No alerts yet.</p>}
    </>
  );
}

export function SettingsPanel({ store, snap }: { store: NewsStore; snap: NewsSnapshot }) {
  const s = snap.settings;
  return (
    <>
      <div className="nix-form">
        <section className="nix-box">
          <h3>Time</h3>
          <label className="nix-field"><span>Time zone</span>
            <select className="mcc-input" value={s.timezone} onChange={e => store.updateSettings({ timezone: e.target.value })}>{TIMEZONES.map(z => <option key={z.id} value={z.id}>{z.label} — {zoneLabel(z.id, snap.now)}</option>)}</select></label>
          <Check label="12-hour clock" checked={s.hour12} onChange={v => store.updateSettings({ hour12: v })} />
          <span className="t2" style={{ fontSize: 11.5 }}>Provider times are converted to this zone; the provider's own time is shown under each row. Clock check: {snap.skew === null ? 'not yet verified' : snap.synced ? 'this device agrees with the server' : 'this device differs from the server by ' + Math.round(snap.skew / 1000) + ' s — countdowns hidden'}.</span>
        </section>
        <section className="nix-box">
          <h3>Calendar defaults</h3>
          <label className="nix-field"><span>Default view</span>
            <select className="mcc-input" value={s.defaultView} onChange={e => store.updateSettings({ defaultView: e.target.value as DatePreset })}>{(['today', 'tomorrow', 'thisWeek', 'nextWeek'] as const).map(p => <option key={p} value={p}>{PRESET_LABEL[p]}</option>)}</select></label>
          <div className="sub">Currencies / countries (none = all)</div>
          <Pills label="Default currencies" options={CURRENCIES.map(c => c.code)} selected={s.currencies} onToggle={v => store.updateSettings({ currencies: toggle(s.currencies, v) })} />
          <div className="sub">Impact levels</div>
          <Pills<Impact> label="Default impact" options={IMPACTS} selected={s.impacts} onToggle={v => store.updateSettings({ impacts: toggle(s.impacts, v) })} />
          <button type="button" className="mcc-btn sm" onClick={() => store.resetCalFilters()}>Apply to the calendar now</button>
        </section>
        <section className="nix-box">
          <h3>News defaults</h3>
          <div className="sub">Categories (none = all)</div>
          <Pills label="Default news categories" options={NEWS_CATEGORIES} selected={s.newsCategories} onToggle={v => { const next = toggle(s.newsCategories, v); store.updateSettings({ newsCategories: next }); store.setFeedFilters({ categories: next }); }} />
        </section>
        <section className="nix-box">
          <h3>Refresh and data</h3>
          <label className="nix-field"><span>Refresh every</span>
            <select className="mcc-input" value={s.refreshMin} onChange={e => store.updateSettings({ refreshMin: Number(e.target.value) })}>{REFRESH_CHOICES.map(m => <option key={m} value={m}>{m} minutes</option>)}</select></label>
          <span className="t2" style={{ fontSize: 11.5 }}>The server also caches provider answers, so faster refreshes do not overload the sources.</span>
          <Check label="Demo mode (fictional sample data, labelled DEMO)" checked={s.demo} onChange={v => store.updateSettings({ demo: v })} />
          <span className="t2" style={{ fontSize: 11.5 }}>Demo mode replaces all live data on this page with labelled samples: upcoming, released, delayed and revised releases, a missing forecast, a provider outage, a stale feed and a duplicate article. Live and demo data are never mixed.</span>
        </section>
      </div>
      <h3 className="mcc-h3">Provider status</h3>
      <ProviderTable providers={snap.providers} now={snap.now} />
    </>
  );
}
