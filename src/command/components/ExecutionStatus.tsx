import type { ReactNode } from 'react';
import type { ExecutionEvidence, IntegrityStatus, IntegrityValue } from '../executionstatus.ts';
import { STATUS_DEFINITIONS } from '../executionstatus.ts';

const icons: Readonly<Record<string, ReactNode>> = {
  market: <><path d="M3 17l5-5 4 3 7-8"/><path d="M15 7h4v4"/><path d="M4 20h16"/></>,
  engine: <><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3"/></>,
  health: <><path d="M12 3 4.5 6v5.5c0 4.5 3 7.5 7.5 9.5 4.5-2 7.5-5 7.5-9.5V6z"/><path d="M9 12h2l1-2 2 4 1-2h1"/></>,
  deployment: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9m-4-16 8 4.5"/></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/></>
};
function Icon({ name }: { name: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>;
}
function Badge({ value, label }: { value: IntegrityValue; label?: string }) {
  return <span className={'mcc-integrity-badge state-' + value.state.toLowerCase()} data-state={value.state} title={value.detail} aria-label={label ? label + ': ' + value.state + '. ' + value.detail : value.state + '. ' + value.detail}><i aria-hidden="true" />{value.state}</span>;
}
function Row({ label, value, field }: { label: string; value: IntegrityValue; field: string }) {
  return <div className="mcc-integrity-row" data-integrity={field}><dt>{label}</dt><dd><Badge value={value} label={label} />{value.state !== 'VERIFIED' ? <small className="mcc-row-detail">{value.detail}</small> : null}</dd></div>;
}
function Card({ icon, title, value, field, children }: { icon: string; title: string; value: IntegrityValue; field: string; children: ReactNode }) {
  return <article className="mcc-integrity-card" data-integrity-card={field} data-state={value.state}>
    <header><span className="mcc-integrity-icon"><Icon name={icon} /></span><h3>{title}</h3><Badge value={value} label={title} /></header>
    <dl>{children}</dl><p>{value.detail}</p>
  </article>;
}
function diagnosticTime(at: number | null): string {
  if (at === null || !Number.isFinite(at) || at <= 0) return 'UNVERIFIED';
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(at)) + ' EAT'; }
  catch { return new Date(at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'; }
}
function Time({ at, field }: { at: number | null; field: string }) {
  return at !== null && Number.isFinite(at) && at > 0 ? <time data-integrity={field} dateTime={new Date(at).toISOString()} title={new Date(at).toISOString()}>{diagnosticTime(at)}</time> : <span data-integrity={field} className="mcc-integrity-unknown">UNVERIFIED</span>;
}
const permissionRows = [
  ['inspection', 'Analytical market inspection'], ['research', 'Historical research'], ['execution', 'Broker execution'], ['transactions', 'Financial transactions'], ['automated', 'Automated order placement']
] as const;
const legend = Object.keys(STATUS_DEFINITIONS) as IntegrityStatus[];

export function ExecutionStatus({ evidence, children }: { evidence: ExecutionEvidence; children?: ReactNode }) {
  const e = evidence;
  /* One-glance posture, derived only from the card evidence above: what needs attention, and why it matters. */
  const checks: ReadonlyArray<readonly [string, IntegrityValue]> = [
    ['Market data', e.market.overall], ['Analysis engine', e.analysis.overall], ['Market scan', e.analysis.scan],
    ['Application health', e.application.overall], ['Deployment integrity', e.deployment.overall]
  ];
  const failedChecks = checks.filter(([, v]) => v.state === 'ERROR' || v.state === 'UNAVAILABLE');
  const watchChecks = checks.filter(([, v]) => v.state === 'DEGRADED');
  const pendingChecks = checks.filter(([, v]) => v.state === 'UNVERIFIED');
  const summaryTone = failedChecks.length ? 'bad' : watchChecks.length || pendingChecks.length ? 'warn' : 'good';
  const labelList = (rows: ReadonlyArray<readonly [string, IntegrityValue]>): string => rows.map(([label]) => label).join(' · ');
  const summaryHead = failedChecks.length
    ? `${failedChecks.length} check${failedChecks.length === 1 ? '' : 's'} failed or unavailable: ${labelList(failedChecks)}`
    : watchChecks.length
      ? `${watchChecks.length} check${watchChecks.length === 1 ? '' : 's'} degraded: ${labelList(watchChecks)}${pendingChecks.length ? ` · still unchecked: ${labelList(pendingChecks)}` : ''}`
      : pendingChecks.length
        ? `Checks still running — no verified result yet for: ${labelList(pendingChecks)}`
        : 'All core checks verified';
  const summaryNote = failedChecks.length || watchChecks.length
    ? 'The reason for each check is shown on its card. Nothing on this panel enables execution.'
    : pendingChecks.length
      ? 'Give the probes a few seconds; unverified means no sufficient evidence yet, not a failure.'
      : 'READ-ONLY mode is active and enforced by the release policy; execution stays disabled.';
  return <section id="mccHealth" className="mcc-execution" aria-labelledby="mccExecutionTitle" tabIndex={-1} data-market-execution="1" data-mode={e.permissions.mode}>
    <header className="mcc-execution-head">
      <div><div className="mcc-execution-kicker"><span />SYSTEM INTEGRITY &amp; ACCESS CONTROLS</div><h2 id="mccExecutionTitle">Market Command Centre</h2><p>System status and capability overview.</p></div>
      <div className="mcc-execution-mode"><span>GLOBAL RELEASE POLICY</span><strong className={'mcc-mode-pill state-' + e.permissions.modeValue.state.toLowerCase()} title={e.permissions.modeValue.detail}><Icon name="lock" />{e.permissions.mode}{e.permissions.modeValue.state === 'VERIFIED' ? <em className="mcc-mode-active">ACTIVE</em> : null}</strong></div>
    </header>
    <div className={'mcc-summary tone-' + summaryTone} data-summary role="status">
      <span className="mcc-summary-dot" aria-hidden="true" />
      <div className="mcc-summary-text"><strong>{summaryHead}</strong><p>{summaryNote}</p></div>
      {e.permissions.modeValue.state === 'VERIFIED' ? <span className="mcc-summary-chip">{e.permissions.mode} active · policy enforced</span> : null}
    </div>
    <div className="mcc-integrity-grid" role="group" aria-label="System capability cards" aria-live="polite">
      <Card icon="market" title="Market data" value={e.market.overall} field="market"><Row label="Provider availability" value={e.market.provider} field="provider" /><Row label="Data freshness" value={e.market.freshness} field="freshness" /></Card>
      <Card icon="engine" title="Analysis engine" value={e.analysis.overall} field="analysis"><Row label="Market scan" value={e.analysis.scan} field="scan" /><div className="mcc-integrity-row"><dt>Last scan</dt><dd><Time at={e.analysis.lastScan} field="last-scan" /></dd></div></Card>
      <Card icon="health" title="Application health" value={e.application.overall} field="application"><Row label="Frontend" value={e.application.frontend} field="frontend" /><Row label="Database" value={e.application.database} field="database" /><Row label="Broker integration" value={e.application.broker} field="broker" /></Card>
      <Card icon="deployment" title="Deployment integrity" value={e.deployment.overall} field="deployment"><Row label="Build identity" value={e.deployment.identity} field="identity" /><Row label="Deployment verification" value={e.deployment.verification} field="verification" /></Card>
    </div>
    <section className="mcc-integrity-permissions" aria-labelledby="mccIntegrityPermissions">
      <div className="mcc-integrity-permission-title"><h3 id="mccIntegrityPermissions">System permissions</h3><span>ANALYSIS_ONLY · policy, not a connection verdict</span></div>
      <dl>{permissionRows.map(([key, title]) => <div key={key} data-permission={key}><dt>{title}</dt><dd><Badge value={e.permissions[key]} label={title} /></dd></div>)}</dl>
    </section>
    <section className="mcc-integrity-diagnostics" aria-labelledby="mccIntegrityDiagnostics">
      <h3 id="mccIntegrityDiagnostics">Diagnostics</h3>
      <dl>
        <div><dt>Last successful health check</dt><dd><Time at={e.application.lastHealth} field="last-health" /></dd></div>
        <div><dt>Last successful database check</dt><dd><Time at={e.application.lastDatabase} field="last-database" /></dd></div>
        <div><dt>Last market-data update</dt><dd><Time at={e.market.lastUpdate} field="last-market" /></dd></div>
        <div><dt>Last successful scan</dt><dd><Time at={e.analysis.lastOk} field="last-scan-ok" /></dd></div>
        <div><dt>Active provider</dt><dd data-integrity="active-provider" title="Last observed provider; data freshness is shown separately." className={e.market.activeProvider ? '' : 'mcc-integrity-unknown'}>{e.market.activeProvider ?? 'UNVERIFIED'}</dd></div>
        <div><dt>API health</dt><dd data-integrity="api"><Badge value={e.application.api} label="API health" /></dd></div>
        <div><dt>Current build SHA</dt><dd data-integrity="build-sha" title={e.deployment.buildShaSource ?? 'No source SHA has been supplied.'}>{e.deployment.buildSha ? <><code>{e.deployment.buildSha}</code><small>{e.deployment.buildShaSource}</small></> : <span className="mcc-integrity-unknown">UNVERIFIED</span>}</dd></div>
        <div><dt>Last successful deployment verification</dt><dd><Time at={e.deployment.lastVerification} field="last-deployment" /></dd></div>
      </dl>
      <p className="mcc-integrity-build">Build ID: <code>{e.deployment.buildId ?? 'UNVERIFIED'}</code><span> · </span>Deployment SHA: <code>{e.deployment.deploymentSha ?? 'UNVERIFIED'}</code></p>
    </section>
    <div className="mcc-integrity-legend" aria-label="Status definitions"><span>Status key</span><dl>{legend.map(key => <div key={key}><dt className={'state-' + key.toLowerCase()}>{key}</dt><dd>{STATUS_DEFINITIONS[key]}</dd></div>)}</dl></div>
    {children ? <div className="mcc-integrity-extra">{children}</div> : null}
  </section>;
}
