import { useEffect, useState } from 'react';
import type { ScannerSnapshot } from '../store.ts';
import type { ConnectionState, Tone } from '../types.ts';
import { countdown, eatTime } from '../model.ts';
import { Dot, Toggle } from './ui.tsx';

const stateTone = (s: ConnectionState): Tone => (s === 'CONNECTED' ? 'good' : s === 'DEGRADED' ? 'gold' : s === 'DISCONNECTED' ? 'bad' : 'muted');
const stateLabel = (s: ConnectionState): string => ({ CONNECTED: 'Connected', DEGRADED: 'Degraded', DISCONNECTED: 'Disconnected', CHECKING: 'Checking…' })[s];

/** Re-renders itself once a second while mounted; the rest of the scanner does not. */
function useClock(now: () => number, active: boolean): number {
  const [t, setT] = useState(now);
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setT(now()), 1000);
    return () => clearInterval(id);
  }, [active, now]);
  return t;
}

export function Header({ snap, now, onScanNow, onAutoScan, onSettings }: {
  snap: ScannerSnapshot; now: () => number; onScanNow: () => void; onAutoScan: (v: boolean) => void; onSettings: () => void;
}) {
  const t = useClock(now, snap.visible);
  const { connection: c, scan } = snap;
  const busy = scan.busy || snap.analysesPending > 0;
  const next = scan.nextAt !== null ? countdown(scan.nextAt - t) : snap.automation.autoScan ? '—' : 'Off';
  const ago = scan.lastAt ? Math.max(0, Math.round((t - scan.lastAt) / 1000)) : null;
  return (
    <header className="msx-head">
      <div className="msx-title">
        <h1>MARKET SCANNER</h1>
        <p>Real-Time Market Intelligence &amp; Opportunity Detection</p>
      </div>
      <div className="msx-status" aria-live="polite">
        <div className="msx-stat" data-status="backend" title={c.backend.detail}>
          <span className="msx-stat-k">Backend</span>
          <span className="msx-stat-v"><Dot tone={stateTone(c.backend.state)} />{stateLabel(c.backend.state)}</span>
        </div>
        <div className="msx-stat" data-status="feed" title={c.feed.detail}>
          <span className="msx-stat-k">Data feed</span>
          <span className="msx-stat-v"><Dot tone={stateTone(c.feed.state)} />{stateLabel(c.feed.state)}</span>
        </div>
        <div className="msx-stat" data-status="last-scan" title={scan.lastAt ? eatTime(scan.lastAt, true) : 'No completed scan yet'}>
          <span className="msx-stat-k">Last scan</span>
          <span className="msx-stat-v mono">{scan.lastAt ? `${eatTime(scan.lastAt)}${ago !== null && ago < 3600 ? ` · ${ago}s ago` : ''}` : busy ? 'Scanning…' : '—'}</span>
        </div>
        <div className="msx-stat" data-status="next-scan">
          <span className="msx-stat-k">Next scan</span>
          <span className="msx-stat-v mono">{next}</span>
        </div>
        <div className="msx-actions">
          <Toggle id="msxAutoScan" label={`Auto Scan ${snap.automation.autoScan ? 'ON' : 'OFF'}`} checked={snap.automation.autoScan} onChange={onAutoScan}
            hint="Re-scan on a timer while this page is open. Analysis only." />
          <button type="button" className="msx-btn msx-btn-gold" id="msxScanNow" onClick={onScanNow} disabled={scan.busy} aria-busy={busy}>
            {scan.busy ? 'SCANNING…' : 'SCAN NOW'}
          </button>
          <button type="button" className="msx-btn msx-btn-icon" id="msxSettingsBtn" onClick={onSettings} aria-label="Scanner settings" title="Scanner settings">⚙</button>
        </div>
      </div>
      {c.feed.state === 'DISCONNECTED' && (
        <div className="msx-banner t-bad" role="alert">Data feed disconnected — {c.feed.detail || 'live prices are not arriving.'} Prices on screen are not current; no signal is treated as live.</div>
      )}
      {c.backend.state === 'DISCONNECTED' && (
        <div className="msx-banner t-bad" role="alert">Signal service unreachable — {c.backend.detail || 'scans cannot run.'}</div>
      )}
    </header>
  );
}
