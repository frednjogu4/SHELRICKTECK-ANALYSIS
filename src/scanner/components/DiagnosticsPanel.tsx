import type { Diagnostics } from '../model.ts';
import { eatTime, VOLATILITY_METHOD_DETAIL } from '../model.ts';
import type { Timeframe } from '../types.ts';

const BUCKET: Record<string, string> = { analysed: 'Analysed', stale: 'Stale', unavailable: 'Unavailable', pending: 'Pending', unsupported: 'Unsupported on this surface' };
const ok = (b: boolean) => (b ? <span className="t-good">reconciles</span> : <span className="t-bad">DOES NOT reconcile</span>);

/** Reconciled scanner diagnostics (model.ts diagnostics). Plain text only; no HTML from any feed is rendered. */
export function DiagnosticsPanel({ d, tf }: { d: Diagnostics; tf: Timeframe }) {
  const a = d.analysis, s = d.signals, v = d.volatility;
  return (
    <details className="msx-card msx-diag" id="msxDiagnostics" data-diagnostics="1">
      <summary className="msx-card-title">Scanner diagnostics · {tf} · {d.listed} markets
        {Object.values(d.reconciled).every(Boolean) ? '' : ' · ⚠ totals do not reconcile'}</summary>
      <div className="msx-diag-grid">
        <dl>
          <dt>Configured markets</dt><dd>{d.configured}{d.missing.length ? ` (${d.missing.length} missing from the catalogue: ${d.missing.join(', ')})` : ''} · {ok(d.reconciled.configured)}</dd>
          <dt>Receiving data</dt><dd>{d.receivingData} of {d.listed} (live quote, current engine reading or fresh {tf} candles)</dd>
          <dt>{tf} analysis</dt><dd data-diag="analysis">{a.analysed} analysed · {a.stale} stale · {a.unavailable} unavailable · {a.pending} pending · {a.unsupported} unsupported = {d.listed} · {ok(d.reconciled.analysis)}</dd>
          <dt>Valid indicators</dt><dd>{d.validIndicators} of {a.analysed} analysed (RSI, ATR, EMA, MACD all finite)</dd>
          <dt>Engine readings</dt><dd data-diag="signals">{s.buy} BUY · {s.sell} SELL · {s.wait} WAIT · {s.noReading} no current reading = {d.listed} · {ok(d.reconciled.signals)}</dd>
          <dt>Volatility</dt><dd data-diag="volatility" title={VOLATILITY_METHOD_DETAIL}>{v.elevated} high · {v.normal} normal · {v.subdued} low · {v.unavailable} unavailable = {d.listed} · {ok(d.reconciled.volatility)}</dd>
          <dt>Provider failures</dt><dd>{d.failures.length} recent · {d.rateLimited} rate-limited now</dd>
          <dt>Last scan</dt><dd>{d.lastScanAt ? eatTime(d.lastScanAt, true) : 'not yet'}{d.scanMs ? ` · took ${(d.scanMs / 1000).toFixed(1)} s` : ''}{d.scanFailed ? ' · FAILED' : ''}</dd>
          <dt>Last successful scan</dt><dd>{d.lastOkAt ? eatTime(d.lastOkAt, true) : 'none yet'}</dd>
        </dl>
        <div className="msx-table-wrap">
          <table className="msx-hist-table" aria-label="Per-market diagnostics">
            <thead><tr><th>Market</th><th>{tf} analysis</th><th>Engine</th><th>Candles closed</th><th>Source</th><th>Detail</th></tr></thead>
            <tbody>
              {d.perMarket.map(m => (
                <tr key={m.symbol} data-diag-market={m.symbol} data-bucket={m.bucket}>
                  <td><b>{m.display}</b></td><td>{BUCKET[m.bucket]}</td><td>{m.signal ?? '—'}</td>
                  <td className="mono">{m.analysedAt ? eatTime(m.analysedAt) : '—'}</td><td>{m.source || '—'}</td><td>{m.detail || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {d.failures.length > 0 && (
          <div className="msx-table-wrap">
            <table className="msx-hist-table" aria-label="Recent failed reads">
              <thead><tr><th>Time</th><th>Market</th><th>TF</th><th>Code</th><th>Detail</th></tr></thead>
              <tbody>{[...d.failures].reverse().map((f, i) => (
                <tr key={`${f.at}-${f.symbol}-${f.timeframe}-${i}`}><td className="mono">{eatTime(f.at)}</td><td>{f.symbol}</td><td>{f.timeframe}</td><td>{f.code}</td><td>{f.detail}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <div className="msx-diag-notlisted">
          <b>Not listed:</b>
          <ul>{d.notListed.map(n => <li key={n.symbol}><b>{n.symbol}</b> — {n.reason}</li>)}</ul>
        </div>
      </div>
    </details>
  );
}
