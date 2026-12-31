import type { Overview, ScannerRow } from '../model.ts';
import { activeOpportunities, eatTime, fmt } from '../model.ts';
import type { Timeframe } from '../types.ts';
import { Card, Pill } from './ui.tsx';

export function OpportunitiesPanel({ rows, o, tf, now, onSelect }: { rows: readonly ScannerRow[]; o: Overview; tf: Timeframe; now: number; onSelect: (symbol: string) => void }) {
  const list = activeOpportunities(rows);
  return (
    <Card title="Active opportunities" className="msx-opps" id="msxOpportunities"
      aside={<span className="msx-hist-stats">{list.length} active{o.expired ? ` · ${o.expired} expired` : ''} · graded on {tf}</span>}>
      {!list.length ? (
        <p className="msx-empty-note" data-opportunities-empty="1">{o.opportunitiesWhy || 'No STRONG or VALID setup right now.'}</p>
      ) : (
        <div className="msx-table-wrap">
          <table className="msx-hist-table" aria-label="Active opportunities">
            <thead><tr><th>Market</th><th>Side</th><th>TF</th><th className="r">Score</th><th className="r">Price</th><th>Setup</th><th>Signal time</th></tr></thead>
            <tbody>
              {list.map(r => {
                const side = r.reading?.side === 'BUY' ? 'BUY' : 'SELL';
                const at = r.reading?.generatedAt ?? null;
                const age = at ? Math.max(0, Math.round((now - at) / 60000)) : null;
                return (
                  <tr key={r.inst.symbol} data-opportunity={r.inst.symbol} onClick={() => onSelect(r.inst.symbol)} style={{ cursor: 'pointer' }}>
                    <td><b>{r.inst.display}</b></td>
                    <td><Pill tone={side === 'BUY' ? 'good' : 'bad'}>{side}</Pill></td>
                    <td>{tf}</td>
                    <td className="r mono">{r.score.score ?? '—'} <span className="t-gold">{r.status}</span></td>
                    <td className="r mono">{fmt(r.quoteFresh ? r.quote.price : r.reading?.entry ?? null, r.inst.digits)}</td>
                    <td title={r.statusDetail}>{r.score.summary.slice(0, 90)}</td>
                    <td className="mono">{at ? `${eatTime(at)}${age !== null ? ` · ${age} min ago` : ''}` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
