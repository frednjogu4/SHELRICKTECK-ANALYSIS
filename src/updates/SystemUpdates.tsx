/*
 * Settings → System updates. Shows only what the local updater recorded;
 * nothing here is estimated. Changes only the automatic-update settings.
 */
import { useSyncExternalStore, type ReactNode } from 'react';
import type { UpdCheck, UpdSnap, UpdStatus, UpdStore } from './store.ts';

const STATUS: Record<string, readonly [string, 'good' | 'warn' | 'bad' | 'muted']> = {
  CURRENT: ['Up to date', 'good'],
  INSTALLED: ['Installed — all critical checks passed', 'good'],
  WAITING_FOR_CI: ['Newer release found — waiting for its tests to pass', 'warn'],
  DEFERRED_SERVICES_RUNNING_OR_UNKNOWN: ['Update available — installs the next time the app starts', 'warn'],
  AUTO_INSTALL_OFF: ['Update available — automatic installation is off', 'warn'],
  INSTALLING: ['Installing…', 'warn'],
  CHECK_FAILED: ['Could not reach GitHub — nothing changed', 'bad'],
  NO_VERIFIED_FORWARD_UPDATE: ['No verified newer release (downgrades are never installed)', 'muted'],
  UNVERIFIED_IDENTITY: ['Installed build identity unknown — automatic updates paused', 'bad'],
  ROLLED_BACK: ['Failed and rolled back — previous version restored and verified', 'bad'],
  ROLLBACK_NEEDS_ATTENTION: ['Failed; restored files need attention', 'bad'],
  REJECTED_VERIFICATION: ['Package rejected by verification', 'bad'],
  BACKUP_FAILED: ['Not installed — the backup could not be verified', 'bad'],
  NOT_INSTALLED: ['Not installed — a pre-installation check failed', 'bad'],
  INSTALL_FAILED: ['Installation failed', 'bad'],
  PREVIOUS_ATTEMPT_FAILED: ['This release failed once — not retried automatically (Check now retries)', 'bad'],
  ALREADY_RUNNING_OR_STALE_LOCK: ['Another update run is in progress', 'warn']
};
const statusOf = (s: string | undefined): readonly [string, 'good' | 'warn' | 'bad' | 'muted'] => (s ? STATUS[s] ?? [s.replace(/_/g, ' ').toLowerCase(), 'muted'] : ['No check recorded yet', 'muted']);
const short = (s: string | null | undefined): string => (s ? String(s).slice(0, 12) : '—');
const when = (iso: string | null | undefined, now: number): string => {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  const ago = s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
  return `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${ago}`;
};
const base = (p: string | null | undefined): string => (p ? String(p).split(/[\\/]/).filter(Boolean).slice(-2).join('/') : '—');

function Pill({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'muted'; children: ReactNode }) {
  return <span className={`su-pill su-${tone}`}>{children}</span>;
}
function Row({ k, children }: { k: string; children: ReactNode }) {
  return <li><span className="k">{k}</span><span className="v">{children}</span></li>;
}
function Checks({ checks }: { checks: readonly UpdCheck[] | undefined }) {
  if (!checks?.length) return null;
  const bad = checks.filter((c) => !c.ok && c.critical).length;
  return (
    <details className="su-checks">
      <summary>{checks.length} health check(s){bad ? ` · ${bad} critical failed` : ' · all critical passed'}</summary>
      <ul>{checks.map((c) => <li key={c.id} className={c.ok ? 'ok' : c.critical ? 'bad' : 'warn'}><b>{c.ok ? 'PASS' : c.critical ? 'FAIL' : 'INFO'}</b> {c.label ?? c.id}{c.critical ? '' : ' (advisory)'} — {c.detail}</li>)}</ul>
    </details>
  );
}

function Status({ d, now }: { d: UpdStatus; now: number }) {
  const st = d.state, lc = st.lastCheck, inst = d.installed;
  const [text, tone] = statusOf(lc?.status);
  const staged = st.staged;
  const latest = lc?.status === 'CURRENT' || lc?.status === 'INSTALLED'
    ? `${short(lc?.installed?.sha ?? inst?.sha)} — this installation`
    : staged?.ok ? `build ${staged.buildId ?? '—'} · v${staged.version ?? '—'} · commit ${short(staged.sha)} (verified ${when(staged.verifiedAt, now)})`
      : lc?.candidate?.sha ? `commit ${short(lc.candidate.sha)}${lc.candidate.commits ? ` (${lc.candidate.commits} commit(s) ahead)` : ''} — not verified yet` : '—';
  const li = st.lastInstall, lb = st.lastBackup, rb = st.rollback;
  return (
    <ul className="info-list su-list">
      <Row k="Installed version">{inst ? `v${inst.version ?? '—'} · build ${inst.buildId ?? '—'} · commit ${short(inst.sha)}${inst.source === 'build.json' ? ' (from the package manifest)' : ''}` : '—'}</Row>
      <Row k="Latest verified release">{latest}</Row>
      <Row k="Update availability"><Pill tone={tone}>{text}</Pill>{lc?.error ? <span className="su-muted"> {lc.error}</span> : null}{lc?.stageError ? <span className="su-muted"> Download: {lc.stageError}</span> : null}</Row>
      <Row k="Last update check">{st.lastCheckAt ? `${when(st.lastCheckAt, now)}${lc?.mode ? ` · ${lc.mode === 'launch' ? 'at app start' : lc.mode === 'scheduled' ? 'scheduled' : 'manual'}` : ''}` : 'None recorded yet'}</Row>
      <Row k="Last successful update">{st.lastSuccessAt ? when(st.lastSuccessAt, now) : 'None recorded by the automatic updater'}</Row>
      <Row k="Backup status">{lb ? <>{lb.verified ? <Pill tone="good">Verified</Pill> : <Pill tone="bad">Not verified</Pill>} {base(lb.dir)} · {when(lb.at, now)} · previous build {lb.previousBuildId ?? '—'}{lb.data?.length ? ` · data: ${lb.data.map((g) => `${g.name} ${g.files} file(s)`).join(', ')}` : ''}</> : 'No automatic backup yet — one is made and verified before every installation'}{typeof d.backups === 'number' ? <span className="su-muted"> · {d.backups} backup folder(s) kept (never deleted automatically)</span> : null}</Row>
      <Row k="Package verification">{staged ? <>{staged.ok ? <Pill tone="good">Passed</Pill> : <Pill tone="bad">Rejected</Pill>} {staged.summary}</> : li?.status === 'REJECTED_VERIFICATION' ? <><Pill tone="bad">Rejected</Pill> {li.error}</> : 'No package downloaded since the last installation'}</Row>
      <Row k="Installation status">{li ? <><Pill tone={statusOf(li.status)[1]}>{statusOf(li.status)[0]}</Pill> {when(li.at, now)}{li.phase && li.status !== 'INSTALLED' ? ` · failed at: ${li.phase}` : ''}{li.error && li.status !== 'INSTALLED' ? <div className="su-muted">{li.error}</div> : null}<Checks checks={li.checks} /></> : 'No installation recorded yet'}{d.running ? <div><Pill tone="warn">Update run in progress</Pill></div> : null}</Row>
      <Row k="Rollback availability">{rb?.available ? `Previous build ${rb.previousBuildId ?? '—'} (commit ${short(rb.previousSha)}) kept in ${base(rb.backupDir)}` : 'Armed: every installation keeps a verified backup and rolls back automatically if a check fails'}</Row>
    </ul>
  );
}

function Controls({ d, store, saving }: { d: UpdStatus; store: UpdStore; saving: boolean }) {
  const s = d.settings;
  const toggle = (k: 'autoCheck' | 'autoDownload' | 'autoInstall', label: string, help: string, disabled = false) => (
    <label className={`su-toggle${disabled ? ' off' : ''}`}>
      <input type="checkbox" checked={s[k]} disabled={saving || disabled} onChange={(e) => { void store.save({ [k]: e.target.checked }); }} />
      <span><b>{label}</b><small>{help}</small></span>
    </label>
  );
  return (
    <div className="su-controls">
      {toggle('autoCheck', 'Automatic update detection', 'Compares the installed commit with GitHub main; only descendants whose CI passed count as newer.')}
      {toggle('autoDownload', 'Automatic package download & verification', 'Downloads the SHA-pinned archive and verifies it; nothing in it runs.', !s.autoCheck)}
      {toggle('autoInstall', 'Automatic installation', 'Installs a verified release while the app is stopped — at the next app start, or while it is closed.', !s.autoDownload)}
      <label className="su-field"><span>Update schedule</span>
        <select value={s.schedule} disabled={saving || !s.autoCheck} onChange={(e) => { void store.save({ schedule: e.target.value }); }} aria-label="Update schedule">
          {d.schedules.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <div className="su-mandatory">
        {d.mandatory.map((m) => <span key={m.id} className="su-lock" title="Runs on every installation; cannot be switched off"><Pill tone="good">Always on</Pill> {m.label}</span>)}
      </div>
      {s.updatedAt ? <p className="su-muted">Settings last changed {s.updatedAt.slice(0, 16).replace('T', ' ')} UTC by {s.updatedBy}.</p> : null}
    </div>
  );
}

function History({ d, now }: { d: UpdStatus; now: number }) {
  const h = d.history;
  return (
    <details className="su-history" open>
      <summary>Update history ({h.total}) {h.verified ? <Pill tone="good">Integrity verified</Pill> : <Pill tone="bad">Integrity check failed — a record was altered or removed</Pill>}</summary>
      {h.entries.length ? (
        <div className="su-scroll"><table>
          <thead><tr><th>When</th><th>Event</th><th>Status</th><th>Change</th><th>Details</th></tr></thead>
          <tbody>{h.entries.map((e) => <tr key={e.seq}><td title={e.at}>{when(e.at, now)}</td><td>{e.event.replace(/_/g, ' ').toLowerCase()}</td><td>{e.status}</td><td>{e.from || e.to ? `${e.from ?? '—'} → ${e.to ?? '—'}` : '—'}</td><td>{e.detail ?? ''}{e.backupDir ? <div className="su-muted">backup {base(e.backupDir)}</div> : null}<Checks checks={e.checks} /></td></tr>)}</tbody>
        </table></div>
      ) : <p className="su-muted">No update events recorded yet.</p>}
    </details>
  );
}

export function SystemUpdates({ store }: { store: UpdStore }) {
  const snap: UpdSnap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const d = snap.data;
  return (
    <div className="su-root">
      <div className="card-head wrap">
        <div><h3>System updates</h3><div className="sub">Verified automatic updates for this Windows installation — backup, health checks and rollback included.</div></div>
        <div className="su-actions">
          <button type="button" className="btn ghost sm" onClick={() => { void store.checkNow(); }} disabled={!d?.available || snap.loading}>Check now</button>
          <button type="button" className="btn ghost sm" onClick={() => { void store.load(); }} disabled={snap.loading}>{snap.loading ? 'Loading…' : 'Refresh'}</button>
        </div>
      </div>
      {snap.flash ? <div className={`su-flash su-${snap.flash.tone}`} role="status">{snap.flash.text}</div> : null}
      {snap.error ? <div className="notice warn su-note" role="alert">{snap.error}</div> : null}
      {!d && !snap.error ? <p className="su-muted">{snap.loading ? 'Reading the update records…' : 'Not loaded yet.'}</p> : null}
      {d && !d.available ? <div className="notice su-note">{d.reason}</div> : null}
      {d && d.available ? <>
        <Status d={d} now={snap.now} />
        <div className="notice su-note"><div><b>When updates install.</b> Files are never replaced while the app is running. A verified update is downloaded and staged in the background; it installs automatically the next time you start the app with START_ALL_LOCAL.bat, or while the app is closed if the background task is set up. Your databases, journals, settings and credentials are never overwritten, and analysis-only / no-execution rules are re-checked before an update counts as successful.</div></div>
        <Controls d={d} store={store} saving={snap.saving} />
        <History d={d} now={snap.now} />
      </> : null}
    </div>
  );
}

export const SYSTEM_UPDATES_CSS = `
.su-root{display:grid;gap:12px}
.su-actions{display:flex;gap:8px}
.su-pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:700;border:1px solid currentColor;white-space:nowrap;margin-right:4px}
.su-good{color:#2ECC8F}.su-warn{color:#F0B45C}.su-bad{color:#F0616D}.su-muted{color:#9AA4B5;font-size:12px}
.su-list .v{text-align:left;overflow-wrap:anywhere}
.su-note{margin:0}
.su-flash{padding:6px 10px;border:1px solid currentColor;border-radius:8px;font-size:13px}
.su-controls{display:grid;gap:8px;border-top:1px solid rgba(255,255,255,.08);padding-top:10px}
.su-toggle{display:flex;gap:10px;align-items:flex-start;cursor:pointer}
.su-toggle.off{opacity:.55}
.su-toggle span{display:grid;gap:2px}.su-toggle small{color:#9AA4B5}
.su-field{display:flex;gap:10px;align-items:center}
.su-mandatory{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12.5px}
.su-history summary,.su-checks summary{cursor:pointer;font-weight:600}
.su-checks{margin-top:4px;font-size:12px}.su-checks ul{margin:4px 0 0;padding-left:16px}
.su-checks li.ok b{color:#2ECC8F}.su-checks li.bad b{color:#F0616D}.su-checks li.warn b{color:#F0B45C}
.su-scroll{overflow-x:auto;margin-top:8px}
.su-history table{width:100%;border-collapse:collapse;font-size:12.5px}
.su-history th,.su-history td{text-align:left;padding:5px 6px;border-bottom:1px solid rgba(255,255,255,.07);vertical-align:top}
.su-history th{color:#9AA4B5;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.04em}
`;
