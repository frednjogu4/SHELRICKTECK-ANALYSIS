/* History & backtest (educational): in-sample frequencies + the analysis ledger. Kept apart from live analysis. */
import type { HistoryReport } from '../history.ts';
import type { LedgerEntry, Snapshot } from '../store.ts';
import { PATTERN_LABEL, TFS, type CandlePattern } from '../types.ts';
import { Sample, dirClass, utc, utcS } from './bits.tsx';

const share = (n: number, d: number) => d ? Math.round(n / d * 100) + '%' : '—';

export function HistoryTab({ s, report, onVerify, onExport, onClear }: { s: Snapshot; report: HistoryReport | null; onVerify(): void; onExport(): void; onClear(): void }) {
  return (
    <div data-testid="sb-history">
      <section className="sb-card" aria-labelledby="sb-hist-h">
        <h3 id="sb-hist-h"><span>Historical behaviour (educational)</span>{s.sample && <Sample />}</h3>
        {!report ? <p className="sb-empty">Run an analysis first — the observation uses the candles loaded for it.</p> : <>
          <p className="sb-note" style={{ marginTop: 0 }}>{report.note}</p>
          <div className="sb-scroll"><table className="sb-table">
            <thead><tr><th>TF</th><th>Period (UTC)</th><th>Candles</th><th>Gaps</th><th>BOS / CHOCH</th><th>Per 100</th><th>Break continued / reversed / open</th><th>Sweeps held / failed / open</th><th>FVG filled</th><th>Status</th></tr></thead>
            <tbody>{report.rows.map(r => {
              const bo = r.breakOutcome, so = r.sweepOutcome, bt = bo.continued + bo.reversed + bo.unresolved, st = so.continued + so.reversed + so.unresolved;
              return <tr key={r.tf} data-hist-tf={r.tf}>
                <td><b className="sb-gold">{r.tf}</b></td>
                <td>{r.from === null || r.to === null ? '—' : `${utcS(r.from)} → ${utcS(r.to)}`}</td>
                <td>{r.bars}</td><td>{r.gaps}</td><td>{r.bos} / {r.choch}</td><td>{r.perHundred}</td>
                <td>{bt ? `${share(bo.continued, bt)} / ${share(bo.reversed, bt)} / ${share(bo.unresolved, bt)} (n=${bt})` : '—'}</td>
                <td>{st ? `${share(so.continued, st)} / ${share(so.reversed, st)} / ${share(so.unresolved, st)} (n=${st})` : '—'}</td>
                <td>{r.fvgFormed ? `${r.fvgFilled} of ${r.fvgFormed}` : '—'}</td>
                <td className={r.status === 'ok' ? '' : 'sb-warnc'}>{r.status}</td>
              </tr>;
            })}</tbody>
          </table></div>
          <h4>Candle pattern frequency (closed candles)</h4>
          <div className="sb-scroll"><table className="sb-table">
            <thead><tr><th>Pattern</th>{TFS.map(tf => <th key={tf}>{tf}</th>)}</tr></thead>
            <tbody>{(Object.keys(PATTERN_LABEL) as CandlePattern[]).filter(p => p !== 'NONE').map(p => <tr key={p}><td>{PATTERN_LABEL[p]}</td>{report.rows.map(r => <td key={r.tf}>{r.bars ? `${r.patterns[p] ?? 0}` : '—'}</td>)}</tr>)}</tbody>
          </table></div>
          <p className="sb-sum sb-neu sb-mono">{report.configVersion} · {report.engineVersion} · look-ahead {report.lookahead} candles</p>
        </>}
      </section>
      <section className="sb-card" style={{ marginTop: 12 }} aria-labelledby="sb-ledger-h" data-testid="sb-ledger">
        <h3 id="sb-ledger-h"><span>Analysis ledger (live analyses only)</span>
          <span className="sb-actions">
            <button type="button" className="sb-btn" onClick={onVerify} disabled={!s.analysis} data-sb-verify>Verify current analysis</button>
            <button type="button" className="sb-btn" onClick={onExport} disabled={!s.analysis} data-sb-export>Export inputs (JSON)</button>
            <button type="button" className="sb-btn" onClick={onClear} disabled={!s.ledger.length}>Clear ledger</button>
          </span>
        </h3>
        {s.verify && <p className={'sb-note ' + (s.verify.ok ? '' : 'bad')} data-verify={String(s.verify.ok)} role="status">{s.verify.ok ? '✓ Reproduced. ' : '✗ Not reproduced. '}{s.verify.detail}</p>}
        <p className="sb-note" style={{ marginTop: s.verify ? 8 : 0 }}>A row is stored when the result changes. Each stores the configuration version, engine version and per-timeframe candle fingerprints, so a re-fetch of the same candles with the same settings reproduces it exactly. SAMPLE analyses are never stored.</p>
        <div className="sb-scroll"><table className="sb-table">
          <thead><tr><th>Time (UTC)</th><th>Overall</th><th>Bull / bear</th><th>Coverage</th><th>Output</th><th>Per TF</th><th>Config</th><th>Feed</th></tr></thead>
          <tbody>
            {[...s.ledger].reverse().slice(0, 30).map((e: LedgerEntry) => <tr key={e.id} data-ledger={e.id} title={'hash ' + e.hash}>
              <td>{utc(e.at).slice(0, 19)}</td>
              <td className={dirClass(e.overall.cls)}>{e.overall.cls}</td>
              <td>{e.overall.bull ?? 'N/A'} / {e.overall.bear ?? 'N/A'}</td>
              <td>{e.overall.coverage}%</td><td>{e.output}</td>
              <td className="sb-mono">{TFS.map(tf => { const x = e.tfs[tf]; return x ? tf + ':' + (x.dir === 'BULLISH' ? '▲' : x.dir === 'BEARISH' ? '▼' : x.dir === 'INSUFFICIENT' ? '·' : '=') : ''; }).join(' ')}</td>
              <td className="sb-mono">{e.configVersion}</td><td>{e.feed}</td>
            </tr>)}
            {!s.ledger.length && <tr><td colSpan={8} className="sb-neu">No live analysis stored yet.</td></tr>}
          </tbody>
        </table></div>
      </section>
    </div>
  );
}
