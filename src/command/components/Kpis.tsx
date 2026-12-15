import type { Overview } from '../model.ts';
import { eatClock } from '../sessions.ts';
import type { Tone } from './ui.tsx';

interface Kpi { id: string; label: string; value: string; pct: string; delta: number | null; tone: Tone; note: string; action: string }

function deltaText(d: number | null): string { return d === null ? '' : d === 0 ? '±0' : (d > 0 ? '▲ ' : '▼ ') + Math.abs(d); }

export function Kpis({ ov, prev, at, loading, onOpen }: { ov: Overview; prev: Overview | null; at: number; loading: boolean; onOpen: (id: string) => void }) {
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) + '%' : '—');
  const d = (k: keyof Overview): number | null => (prev && typeof prev[k] === 'number' && typeof ov[k] === 'number' ? (ov[k] as number) - (prev[k] as number) : null);
  const kpis: Kpi[] = [
    { id: 'total', label: 'Total instruments', value: String(ov.total), pct: ov.withProvider + ' with a provider', delta: null, tone: 'gold', note: ov.liveQuotes + ' live quotes now', action: 'Open the watchlist' },
    { id: 'opps', label: 'Active opportunities', value: loading ? '…' : String(ov.opportunities), pct: ov.directional ? ov.opportunities + ' of ' + ov.directional + ' directional readings qualified' : 'No directional reading', delta: d('opportunities'), tone: ov.opportunities ? 'gold' : 'muted', note: 'Validated engine setups', action: 'Show opportunities' },
    { id: 'bull', label: 'Bullish markets', value: loading ? '…' : String(ov.bullish), pct: pct(ov.bullish, ov.trendKnown) + ' of ' + ov.trendKnown + ' read', delta: d('bullish'), tone: 'good', note: 'D1/H4/H1 trend majority', action: 'Filter bullish markets' },
    { id: 'bear', label: 'Bearish markets', value: loading ? '…' : String(ov.bearish), pct: pct(ov.bearish, ov.trendKnown) + ' of ' + ov.trendKnown + ' read', delta: d('bearish'), tone: 'bad', note: 'D1/H4/H1 trend majority', action: 'Filter bearish markets' },
    { id: 'vol', label: 'High volatility', value: loading ? '…' : String(ov.highVol), pct: pct(ov.highVol, ov.volKnown) + ' of ' + ov.volKnown + ' read', delta: d('highVol'), tone: ov.highVol ? 'warn' : 'muted', note: 'H1 ATR ≥ 1.3× median range', action: 'Filter high-volatility markets' },
    { id: 'data', label: 'Market data status', value: ov.dataStatus === 'LIVE' ? 'LIVE' : ov.dataStatus === 'DEGRADED' ? 'DEGRADED' : ov.dataStatus === 'DOWN' ? 'DOWN' : 'CHECKING', pct: ov.liveQuotes + ' / ' + ov.publicFeeds + ' public feeds ticking', delta: null, tone: ov.dataStatus === 'LIVE' ? 'good' : ov.dataStatus === 'DOWN' ? 'bad' : ov.dataStatus === 'DEGRADED' ? 'warn' : 'muted', note: ov.latestTick ? 'Last tick ' + eatClock(ov.latestTick, true) + ' EAT' : 'No tick yet', action: 'Open system health' }
  ];
  return (
    <div className="mcc-kpis" role="list" aria-label="Global market overview">
      {kpis.map(k => (
        <button type="button" key={k.id} role="listitem" className={'mcc-kpi t-' + k.tone} onClick={() => onOpen(k.id)} title={k.action} data-kpi={k.id}>
          <span className="mcc-kpi-label">{k.label}</span>
          <span className="mcc-kpi-row">
            <b className="mcc-kpi-value">{k.value}</b>
            {k.delta !== null ? <span className={'mcc-kpi-delta ' + (k.delta > 0 ? 'up' : k.delta < 0 ? 'down' : '')} title="Change since the previous analysis cycle">{deltaText(k.delta)}</span> : null}
          </span>
          <span className="mcc-kpi-pct">{k.pct}</span>
          <span className="mcc-kpi-note">{k.note} · {eatClock(at)} EAT</span>
        </button>
      ))}
    </div>
  );
}
