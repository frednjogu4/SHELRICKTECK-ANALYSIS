/* 7 · Account Management — the authoritative account, integrations, isolation and execution scope. */
import type { PortfolioSnapshot, PortfolioStore } from '../store.ts';
import { keyFingerprint } from '../engine.ts';
import { Card, money, pct, when, NA, type Hooks } from './common.tsx';

export function Accounts({ snap, store, hooks }: { snap: PortfolioSnapshot; store: PortfolioStore; hooks: Hooks }) {
  const a = snap.account, s = snap.scope, cap = snap.connection.capability;
  return (
    <div className="pf-stack">
      <Card title="Active account" sub="One authoritative account service: the identity verified by the broker connection. Every figure in Trading & Portfolio belongs to this account only."
        actions={<><button type="button" className="pf-btn sm" disabled={!s || s.broker !== 'mt5' || snap.connection.status === 'unavailable'} onClick={() => { void store.sync(true); void store.loadHistory(); }}>Re-verify account</button>
          <button type="button" className="pf-btn sm" onClick={() => hooks.openConnections()}>Connections</button></>}>
        {!s ? <div className="pf-empty">{snap.connection.text} Connect Exness MT5 (PC-local app) in Settings → Connections.</div> : (
          <dl className="pf-facts">
            <dt>Broker</dt><dd>{s.brokerLabel}</dd>
            <dt>Mode</dt><dd><span className={'pf-mode ' + (s.environment ?? 'none')}>{s.environment ? s.environment.toUpperCase() : 'UNVERIFIED'}</span>{s.environment === 'real' ? ' Real money' : s.environment === 'demo' ? ' Demo funds' : ''}</dd>
            <dt>Account</dt><dd className="mono">{s.accountMasked}</dd>
            <dt>Server</dt><dd>{a?.server ?? NA}</dd>
            <dt>Currency · leverage</dt><dd>{(s.currency ?? NA) + ' · ' + (a?.leverage ? '1:' + a.leverage : NA)}</dd>
            <dt>Balance · equity</dt><dd>{money(a?.balance, s.currency) + ' · ' + money(a?.equity, s.currency)}</dd>
            <dt>Margin · free · level</dt><dd>{money(a?.margin, s.currency) + ' · ' + money(a?.freeMargin, s.currency) + ' · ' + (a && a.margin && a.margin > 0 ? pct(a.marginLevel, 0) : 'no margin in use')}</dd>
            <dt>Account binding</dt><dd className="mono" title="Short fingerprint of the bridge's account key; the full key is never shown">{keyFingerprint(a?.bindingKey ?? null)}</dd>
            <dt>Last verified</dt><dd>{a?.verifiedAt ? when(a.verifiedAt) + ' EAT' : a?.at ? when(a.at) + ' EAT' : NA}</dd>
            <dt>Sync</dt><dd><span className={'pf-pill ' + snap.connection.status}>{snap.connection.status.toUpperCase()}</span> {snap.connection.text}</dd>
            <dt>Reconciliation</dt><dd>{snap.reconcile.checks.length ? snap.reconcile.checks.map(c => (c.ok ? '✓ ' : '✗ ') + c.label + ' (' + c.detail + ')').join(' · ') : 'Not available yet'}</dd>
          </dl>
        )}
      </Card>

      <Card title="Execution scope on this surface" sub="Position and order management uses the existing bridge controls. Nothing here enables execution.">
        {snap.connection.hosted ? <p className="pf-note">Hosted page: analysis and account facts only. Manual execution runs only in the PC-local app (http://127.0.0.1:8788/app).</p>
          : cap ? (
            <dl className="pf-facts">
              <dt>Contract</dt><dd>{cap.version}</dd>
              <dt>Modes</dt><dd>{cap.environments.map(e => e.toUpperCase()).join(' · ') || 'None'}</dd>
              <dt>Actions</dt><dd>{cap.actions.join(' · ').replace(/_/g, ' ')}</dd>
              <dt>Bridge caps</dt><dd>{'max ' + cap.maxLotsPerOrder + ' lots per order · ' + cap.maxRiskPct + '% risk per trade · ' + cap.maxDailyLossPct + '% daily loss · ' + cap.maxOpenPositions + ' open position(s)'}</dd>
            </dl>
          ) : <p className="pf-note">The connected bridge does not advertise local manual execution: all pages are read-only.</p>}
      </Card>

      <Card title="Integrations" sub="Every broker integration the app has, with its real state. Accounts are never combined.">
        <div className="pf-table-wrap"><table className="pf-table">
          <thead><tr><th>Integration</th><th>Status</th><th>Detail</th></tr></thead>
          <tbody>{snap.integrations.map(i => <tr key={i.id}><td><b>{i.label}</b></td><td><span className={'pf-status ' + i.tone}>{i.status}</span></td><td className="pf-mute">{i.detail}</td></tr>)}</tbody>
        </table></div>
      </Card>

      <Card title="Account isolation">
        <ul className="pf-list">
          <li>Positions, orders, deals and analytics are held per account scope (broker + bridge account key + DEMO/REAL). Switching account or mode clears them before the new account is read{snap.scopeChangedAt ? ' — last switch ' + when(snap.scopeChangedAt) + ' EAT' : ''}.</li>
          <li>Replies for a previous account, or rows the bridge tags with another account key, are discarded.</li>
          <li>Paper, demo-simulation and hypothetical records stay in their own modules and are never added to these figures.</li>
          <li>Account numbers are masked; credentials and the full binding key are never shown.</li>
        </ul>
      </Card>
    </div>
  );
}
