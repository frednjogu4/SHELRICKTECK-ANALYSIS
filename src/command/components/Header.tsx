import { useEffect, useState } from 'react';
import type { CommandSnapshot } from '../store.ts';
import { countdown, eatClock, eatDate } from '../sessions.ts';
import { HEALTH_LABEL, HEALTH_TONE } from '../health.ts';
import type { HealthItem } from '../types.ts';
import { Dot, type Tone } from './ui.tsx';

/** The clock re-renders on its own every second; the rest of the header follows the store. */
function NairobiClock({ now }: { now: () => number }) {
  const [t, setT] = useState(now());
  useEffect(() => { const id = setInterval(() => setT(now()), 1000); return () => clearInterval(id); }, [now]);
  return (
    <div className="mcc-clock" aria-label="Nairobi time">
      <b data-mcc-clock>{eatClock(t, true)}</b>
      <span>{eatDate(t)} · Nairobi (EAT, UTC+3)</span>
    </div>
  );
}

function Chip({ label, value, tone, title }: { label: string; value: string; tone: Tone; title?: string | undefined }) {
  return (
    <div className="mcc-chip" title={title}>
      <span className="mcc-chip-k">{label}</span>
      <span className="mcc-chip-v"><Dot tone={tone} />{value}</span>
    </div>
  );
}

const find = (items: readonly HealthItem[], id: string): HealthItem | undefined => items.find(i => i.id === id);

export function Header({ snap, now, onRefresh, onSettings }: { snap: CommandSnapshot; now: () => number; onRefresh: () => void; onSettings: () => void }) {
  const ov = snap.overview;
  const dataTone: Tone = ov.dataStatus === 'LIVE' ? 'good' : ov.dataStatus === 'DEGRADED' ? 'warn' : ov.dataStatus === 'DOWN' ? 'bad' : 'muted';
  const dataText = ov.dataStatus === 'LIVE' ? 'Live' : ov.dataStatus === 'DEGRADED' ? 'Degraded' : ov.dataStatus === 'DOWN' ? 'Unavailable' : 'Checking…';
  const ai = find(snap.health, 'ai');
  const ex = find(snap.health, 'exness');
  const mt5 = find(snap.health, 'mt5');
  const brokerState = ex && ex.state === 'OPERATIONAL' ? ex : mt5 && mt5.state === 'OPERATIONAL' ? mt5 : ex;
  const brokerText = !brokerState ? '—' : snap.hosted ? 'PC app only' : brokerState.state === 'OPERATIONAL' ? (ex?.state === 'OPERATIONAL' ? 'Exness verified' : 'Bridge open, account unverified') : HEALTH_LABEL[brokerState.state];
  const t = snap.now;
  const nextIn = snap.nextCycleAt !== null ? Math.max(0, snap.nextCycleAt - t) : null;
  const open = snap.sessions.filter(s => s.status === 'OPEN').map(s => s.def.label);
  return (
    <header className="mcc-header">
      <div className="mcc-title">
        <div className="mcc-eyebrow">SHELRICKTECK-ANALYSIS · ANALYSIS ONLY</div>
        <h1 id="commandTitle">MARKET COMMAND CENTRE</h1>
        <p className="mcc-subtitle">Global Market Intelligence | AI Analysis | Real-Time Monitoring</p>
      </div>
      <NairobiClock now={now} />
      <div className="mcc-chips" role="status" aria-live="polite">
        <Chip label="Market data" value={dataText + ' · ' + ov.liveQuotes + '/' + ov.publicFeeds} tone={dataTone}
          title={'Live quotes in the last minute from ' + ov.liveQuotes + ' of ' + ov.publicFeeds + ' public feeds. Price stream: ' + snap.feed.status + (snap.feed.detail ? ' (' + snap.feed.detail + ')' : '')} />
        <Chip label="AI engine" value={ai ? HEALTH_LABEL[ai.state] : '—'} tone={ai ? HEALTH_TONE[ai.state] : 'muted'} title={ai?.detail} />
        <Chip label="Broker" value={brokerText} tone={brokerState ? (snap.hosted ? 'muted' : HEALTH_TONE[brokerState.state]) : 'muted'} title={(ex?.detail ?? '') + (mt5 ? ' · MT5 bridge: ' + mt5.detail : '')} />
        <Chip label="Last update" value={ov.latestTick ? eatClock(ov.latestTick, true) : '—'} tone={ov.latestTick && t - ov.latestTick < 60_000 ? 'good' : 'muted'} title="Newest live tick across the watchlist (EAT)" />
        <Chip label="Next cycle" value={nextIn === null ? 'Paused' : nextIn < 1000 ? 'Running…' : Math.ceil(nextIn / 1000) + ' s'} tone="muted"
          title={'Analysis cycle every 60 s while this page is open' + (snap.analysesPending ? ' · ' + snap.analysesPending + ' analyses queued' : '')} />
        <Chip label="Session" value={open.length ? open.join(' + ') : (snap.sessions.some(s => s.status === 'HOLIDAY') ? 'Market holiday' : snap.sessions.some(s => s.status === 'WEEKEND') ? 'FX weekend' : 'Between sessions')} tone={open.length ? 'gold' : 'muted'}
          title={snap.sessions.map(s => s.def.label + ': ' + s.status.toLowerCase() + (s.countdownMs !== null ? ' (' + (s.status === 'OPEN' ? 'closes in ' : 'opens in ') + countdown(s.countdownMs) + ')' : '')).join(' · ')} />
      </div>
      <div className="mcc-actions">
        <button type="button" className="mcc-btn primary" onClick={onRefresh} disabled={snap.scan.busy} data-mcc-refresh>{snap.scan.busy ? 'Refreshing…' : 'Refresh'}</button>
        <button type="button" className="mcc-btn" onClick={onSettings} aria-haspopup="dialog">Settings</button>
      </div>
    </header>
  );
}
